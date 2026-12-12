#Requires -Version 7.4
$ErrorActionPreference = 'Stop'
$updater = Join-Path $PSScriptRoot '../scripts/update.ps1'
$repo = 'JiaYang-BUAA/Antigravity-Desktop-Usage-Monitor-Windows'
$mock = @{ApiUrl = "https://api.github.com/repos/$repo/releases/latest"; Downloads = 0}

function Invoke-WebRequest {
    [CmdletBinding()]
    param(
        [uri]$Uri, [string]$OutFile, [string]$UserAgent, [hashtable]$Headers,
        [string]$Method, [switch]$SkipHttpErrorCheck,
        [int]$ConnectionTimeoutSeconds, [int]$OperationTimeoutSeconds, [int]$MaximumRedirection
    )

    if ($Uri.AbsoluteUri -ceq $mock.ApiUrl -and !$OutFile -and $MaximumRedirection -eq 0) {
        if ($mock.Restriction) { return $mock.Restriction }
        return @{StatusCode = 200; Content = $mock.Release | ConvertTo-Json -Depth 5 -Compress}
    }
    if ($Method -eq 'Head' -and $Uri.AbsoluteUri -ceq "https://github.com/$repo/releases/latest" -and $MaximumRedirection -eq 0) {
        return @{StatusCode = 302; Headers = @{Location = @($mock.Location)}}
    }
    if ($OutFile -and $Uri.AbsoluteUri -ceq $mock.Release.assets[0].browser_download_url) {
        $mock.Downloads++
        Copy-Item -LiteralPath $mock.FixtureZip -Destination $OutFile
        return
    }
    throw 'Unexpected HTTP request in offline updater test.'
}

function Assert-Equal($Actual, $Expected, [string]$Label) {
    if ($Actual -cne $Expected) { throw "${Label}: expected '$Expected' and got '$Actual'." }
}

function Assert-Rejected([string]$Expected, [scriptblock]$Action) {
    try { & $Action }
    catch {
        if ($_.Exception.Message -like "*$Expected*") { return }
        throw
    }
    throw "Expected update rejection containing '$Expected'."
}

function New-ReleaseFixture([string]$Version, [string]$ExtraPath, [switch]$WrongPackageVersion, [switch]$WrongDigest) {
    $mock.FixtureZip = Join-Path $testRoot.FullName "fixture-$Version.zip"
    $files = [ordered]@{
        'package.json' = @{name = 'antigravity-usage-monitor-windows'; version = $Version} | ConvertTo-Json -Compress
        'package-files.json' = ''
        'scripts/launch.ps1' = 'launch stub'
        'scripts/update.ps1' = 'updater stub'
        'src/monitor.mjs' = 'runtime stub'
        'assets/monitor.js' = 'view stub'
        'assets/placement.js' = 'placement stub'
    }
    if ($WrongPackageVersion) {
        $files['package.json'] = @{name = 'antigravity-usage-monitor-windows'; version = '0.1.0'} | ConvertTo-Json -Compress
    }
    if ($ExtraPath) { $files[$ExtraPath] = 'unsafe entry' }
    $files['package-files.json'] = ConvertTo-Json -InputObject @($files.Keys) -Compress
    $zip = [IO.Compression.ZipFile]::Open($mock.FixtureZip, [IO.Compression.ZipArchiveMode]::Create)
    try {
        foreach ($relative in $files.Keys) {
            $writer = [IO.StreamWriter]::new($zip.CreateEntry($relative).Open())
            try { $writer.Write($files[$relative]) } finally { $writer.Dispose() }
        }
    } finally { $zip.Dispose() }
    $digest = (Get-FileHash -LiteralPath $mock.FixtureZip -Algorithm SHA256).Hash.ToLowerInvariant()
    $archive = "antigravity-usage-monitor-windows-$Version.zip"
    $mock.Release = @{
        tag_name = "v$Version"
        draft = $false
        prerelease = $false
        assets = @(@{
            name = $archive
            browser_download_url = "https://github.com/$repo/releases/download/v$Version/$archive"
            digest = 'sha256:' + $(if ($WrongDigest) { '0' * 64 } else { $digest })
            size = (Get-Item -LiteralPath $mock.FixtureZip).Length
            state = 'uploaded'
        })
    }
}

function Test-LaunchActivation([string]$Directory) {
    # Keep this launcher and its Antigravity profile isolated from the live app.
    $previousLocal = $env:LOCALAPPDATA
    $previousRoaming = $env:APPDATA
    $env:LOCALAPPDATA = Join-Path $Directory 'local'
    $env:APPDATA = Join-Path $Directory 'roaming'
    try {
        $root = Join-Path $Directory 'programs'
        $state = (New-Item -ItemType Directory -Path (Join-Path $env:LOCALAPPDATA 'AntigravityUsageMonitor') -Force).FullName
        $profile = (New-Item -ItemType Directory -Path (Join-Path $env:APPDATA 'Antigravity') -Force).FullName
        $fakeApp = Join-Path $Directory 'Antigravity.exe'
        New-Item -ItemType File -Path $fakeApp | Out-Null
        Set-Content -LiteralPath (Join-Path $profile 'DevToolsActivePort') -Value '28469'

        function Get-CimInstance([string]$Filter) {
            [pscustomobject]@{
                ProcessId = 801
                ExecutablePath = $fakeApp
                CommandLine = 'Antigravity.exe --remote-debugging-port=0'
            }
        }
        function Get-NetTCPConnection {
            [CmdletBinding()]
            param([string]$State, [int]$LocalPort)
            [pscustomobject]@{ OwningProcess = 801; LocalAddress = '127.0.0.1' }
        }

        $uniqueMutex = 'Local\AntigravityUsageMonitor-Test-' + [guid]::NewGuid().ToString('N')
        $launcherCode = (Get-Content -LiteralPath (Join-Path $PSScriptRoot '../scripts/launch.ps1') -Raw).
            Replace('Local\AntigravityUsageMonitor-0', $uniqueMutex)
        function Add-LauncherFixture([string]$Version, [switch]$Ready) {
            $destination = Join-Path $root $Version
            [void][IO.Directory]::CreateDirectory((Join-Path $destination 'scripts'))
            [void][IO.Directory]::CreateDirectory((Join-Path $destination 'src'))
            Set-Content -LiteralPath (Join-Path $destination 'scripts/launch.ps1') -Value $launcherCode
            Set-Content -LiteralPath (Join-Path $destination 'src/monitor.mjs') -Value "console.log('$Version');"
            if ($Ready) { Set-Content -LiteralPath (Join-Path $destination '.update-ready') -Value $Version }
        }
        Add-LauncherFixture '0.1.9'
        Add-LauncherFixture '0.1.10' -Ready
        Add-LauncherFixture '0.1.11'
        $entry = Join-Path $root '0.1.9/scripts/launch.ps1'
        $stateFile = Join-Path $state 'monitor.json'
        Set-Content -LiteralPath $stateFile -Value '{"settings":{"autoUpdate":true}}'
        Assert-Equal (& $entry -AntigravityExe $fakeApp -Console) '0.1.10' 'First activation ignores unfinished versions'
        Assert-Equal (Get-Content -LiteralPath (Join-Path $root '.active-version') -Raw) '0.1.10' 'Active version remembered'
        Set-Content -LiteralPath (Join-Path $root '0.1.11/.update-ready') -Value '0.1.11'
        Set-Content -LiteralPath $stateFile -Value '{"settings":{"autoUpdate":false}}'
        Assert-Equal (& $entry -AntigravityExe $fakeApp -Console) '0.1.10' 'Disabling updates keeps the active version'
        Set-Content -LiteralPath $stateFile -Value '{"settings":{"autoUpdate":true}}'
        Assert-Equal (& $entry -AntigravityExe $fakeApp -Console) '0.1.11' 'Re-enabled updates activate the staged version'
    } finally {
        $env:LOCALAPPDATA = $previousLocal
        $env:APPDATA = $previousRoaming
    }
}

$testRoot = [IO.Directory]::CreateTempSubdirectory('antigravity-update-test-')
try {
    $installRoot = New-Item -ItemType Directory -Path (Join-Path $testRoot.FullName 'install')
    $previous = New-Item -ItemType Directory -Path (Join-Path $installRoot.FullName '0.1.9')
    $original = Join-Path $previous.FullName 'retained.txt'
    Set-Content -LiteralPath $original -Value 'existing version'
    $settings = Join-Path $testRoot.FullName 'monitor.json'
    Set-Content -LiteralPath $settings -Value '{"settings":{"autoUpdate":true}}'

    New-ReleaseFixture -Version '0.1.10'
    $result = & $updater -InstallRoot $installRoot.FullName -CurrentVersion '0.1.10' | ConvertFrom-Json
    Assert-Equal $result.status 'current' 'Equal version'
    Assert-Equal $mock.Downloads 0 'No download when current'
    $reset = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds() + 600
    $mock.Restriction = @{StatusCode = 403; Headers = @{'X-RateLimit-Remaining' = @('0'); 'X-RateLimit-Reset' = @("$reset")}}
    $mock.Location = "https://github.com/$repo/releases/tag/v0.1.10"
    $result = & $updater -InstallRoot $installRoot.FullName -CurrentVersion '0.1.10' | ConvertFrom-Json
    Assert-Equal $result.status 'current' 'Official redirect confirms the current version'
    $result = & $updater -InstallRoot $installRoot.FullName -CurrentVersion '0.1.9' | ConvertFrom-Json
    Assert-Equal $result.status 'rate-limited' 'A newer tag alone cannot authorize a download'
    Assert-Equal $result.nextCheckAt (($reset + 2) * 1000L) 'Retry after GitHub reset'
    $mock.Restriction = @{StatusCode = 429; Headers = @{'Retry-After' = @('300')}}
    $mock.Location = 'https://example.invalid/releases/tag/v0.1.10'
    $earliest = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds() + 300
    $result = & $updater -InstallRoot $installRoot.FullName -CurrentVersion '0.1.10' | ConvertFrom-Json
    Assert-Equal $result.status 'rate-limited' 'Untrusted redirect ignored'
    Assert-Equal ($result.nextCheckAt -ge $earliest * 1000L) $true 'Retry-After honored'
    Assert-Equal $mock.Downloads 0 'No unverified downloads'
    $mock.Restriction = $null
    $result = & $updater -InstallRoot $installRoot.FullName -CurrentVersion '0.1.9' | ConvertFrom-Json
    Assert-Equal $result.status 'ready' 'Successful update status'
    Assert-Equal $result.version '0.1.10' 'New version'
    $marker = Join-Path $installRoot.FullName '0.1.10/.update-ready'
    Assert-Equal (Get-Content -LiteralPath $marker) '0.1.10' 'Activation marker'
    Assert-Equal (Get-Content -LiteralPath (Join-Path $installRoot.FullName '0.1.10/src/monitor.mjs')) 'runtime stub' 'Extracted runtime'
    $result = & $updater -InstallRoot $installRoot.FullName -CurrentVersion '0.1.9' | ConvertFrom-Json
    Assert-Equal $result.status 'ready' 'Reuse verified update'
    Assert-Equal $mock.Downloads 1 'Verified package downloaded once'

    New-ReleaseFixture -Version '0.1.11' -WrongDigest
    Assert-Rejected 'SHA-256' { & $updater -InstallRoot $installRoot.FullName -CurrentVersion '0.1.10' }
    New-ReleaseFixture -Version '0.1.12' -ExtraPath '../escape'
    Assert-Rejected 'unsafe or duplicate' { & $updater -InstallRoot $installRoot.FullName -CurrentVersion '0.1.11' }
    New-ReleaseFixture -Version '0.1.13' -WrongPackageVersion
    Assert-Rejected 'version does not match' { & $updater -InstallRoot $installRoot.FullName -CurrentVersion '0.1.12' }

    Assert-Equal ((Get-ChildItem -LiteralPath $installRoot.FullName -Force).Name | Sort-Object | Join-String -Separator ',') '0.1.10,0.1.9' 'No partial version or temporary directory'
    Assert-Equal (Get-Content -LiteralPath $original) 'existing version' 'Original version preserved'
    Assert-Equal (Get-Content -LiteralPath $settings) '{"settings":{"autoUpdate":true}}' 'User state preserved'
    Assert-Equal (Test-Path -LiteralPath (Join-Path $testRoot.FullName 'escape')) $false 'No file outside installation'
    Test-LaunchActivation (Join-Path $testRoot.FullName 'activation')
    Write-Output 'Updater tests passed: download validation, staged activation, opt-out, and state preservation.'
} finally {
    $temporary = Get-Item -LiteralPath $testRoot.FullName -ErrorAction SilentlyContinue
    if ($temporary -is [IO.DirectoryInfo] -and $temporary.Name -ceq $testRoot.Name -and
        $temporary.Parent.FullName -eq [IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd([IO.Path]::DirectorySeparatorChar) -and
        !($temporary.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        Remove-Item -LiteralPath $temporary.FullName -Recurse -Force
    }
}
