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

function Test-AppRestart {
    . (Join-Path $PSScriptRoot '../scripts/recover-update.ps1')
    $script:appPath = 'C:\Fixture\Antigravity.exe'
    $since = [datetime]::Now.AddSeconds(-30)
    $candidate = [pscustomobject]@{
        ExecutablePath=$script:appPath; ProcessId=888; CreationDate=$since.AddSeconds(12)
        CommandLine='"C:\Fixture\Antigravity.exe" --updated'
    }
    $fixture = @{ current=$candidate; idle=$true; exits=$true; requests=0 }
    $process = [pscustomobject]@{ Id=888; HasExited=$false }
    $process | Add-Member ScriptMethod WaitForExit { param($timeout)
        if ($fixture.exits) { $fixture.current=$null }
        return $fixture.exits
    }
    function Get-AntigravityMainProcess { if ($fixture.current) { $fixture.current } }
    function Get-Process { param($Name) $true }
    function Get-Item { param($LiteralPath) @{VersionInfo=@{FileVersion='2.40.0'}} }
    function Request-IdleAppExit { param($Process) $fixture.requests++; return $fixture.idle }

    Assert-Equal (Wait-UpdateRestart '2.39.0' $since 0).ProcessId 888 'Fresh updated app'
    Assert-Equal (Test-UpdateRestart $candidate $since '2.40.0') $false 'No version transition'
    Assert-Equal (Test-UpdateRestart $candidate ([datetime]::Now) '2.39.0') $false 'Old process'
    $fixture.current=$null
    Assert-Equal (Wait-UpdateRestart '2.39.0' $since 0) $null 'Manual quit'
    $fixture.current=$candidate
    $original=$candidate.CommandLine
    foreach ($line in @('Antigravity.exe','Antigravity.exe --updated --type=renderer','Antigravity.exe --updated example://link')) {
        $candidate.CommandLine=$line
        Assert-Equal (Wait-UpdateRestart '2.39.0' $since 0) $null 'Ignore other launches'
    }
    $candidate.CommandLine='Antigravity.exe --remote-debugging-port=0'
    Assert-Equal (Wait-UpdateRestart '2.39.0' $since 0).ProcessId 888 'Reconnect with preserved flags'
    $candidate.CommandLine=$original
    $fixture.current=@($candidate,$candidate)
    Assert-Equal (Invoke-UpdateRecovery $candidate $process $since '2.39.0') 'changed' 'Ambiguous windows'
    Assert-Equal $fixture.requests 0 'No unsafe exit'
    $fixture.current=$candidate
    $fixture.idle=$false
    Assert-Equal (Invoke-UpdateRecovery $candidate $process $since '2.39.0') 'busy-or-unavailable' 'Do not interrupt work'
    $fixture.idle=$true
    $fixture.exits=$false
    Assert-Equal (Invoke-UpdateRecovery $candidate $process $since '2.39.0') 'quit-timeout' 'No forced exit'
    $fixture.exits=$true
    Assert-Equal (Invoke-UpdateRecovery $candidate $process $since '2.39.0') 'restart' 'Restart only after a normal exit'
    Write-Output 'App restart checks passed.'
}

function Test-MonitorHandoff([string]$Directory) {
    $oldLocal=$env:LOCALAPPDATA
    $oldRoaming=$env:APPDATA
    try {
        $env:LOCALAPPDATA=Join-Path $Directory 'local'
        $env:APPDATA=Join-Path $Directory 'roaming'
        $scripts=Join-Path $Directory 'scripts'
        $src=Join-Path $Directory 'src'
        $profile=Join-Path $env:APPDATA 'Antigravity'
        foreach ($dir in @($scripts,$src,$profile)) { [void][IO.Directory]::CreateDirectory($dir) }
        $dummy=Join-Path $Directory 'Antigravity.exe'
        Set-Content -LiteralPath $dummy -Value 'dummy'
        Set-Content -LiteralPath (Join-Path $profile 'DevToolsActivePort') -Value '28469'
        Set-Content -LiteralPath (Join-Path $src 'monitor.mjs') -Value 'console.log(process.argv.slice(2).join(" "));'
        $entry=Join-Path $scripts 'launch.ps1'
        $code=(Get-Content -LiteralPath (Join-Path $PSScriptRoot '../scripts/launch.ps1') -Raw).
            Replace('Local\AntigravityUsageMonitor-0', "Local\MonitorTest-$([guid]::NewGuid())")
        Set-Content -LiteralPath $entry -Value $code
        $recovery=Join-Path $scripts 'recover-update.ps1'
        Copy-Item -LiteralPath (Join-Path $PSScriptRoot '../scripts/recover-update.ps1') -Destination $recovery
        Add-Content -LiteralPath $recovery -Value 'function Request-IdleAppExit { $flow.quit++; return $true }'
        $flow=@{pid=901; quit=0; starts=0; version='2.39.0'; epoch=[datetime]::Now.AddSeconds(-18)}
        function Get-Item { param($LiteralPath) @{VersionInfo=@{FileVersion=$flow.version}} }
        function Get-CimInstance {
            if (!$flow.pid) { return }
            $argsText=if ($flow.pid -eq 902) { '--updated' } else { '--remote-debugging-port=0' }
            [pscustomobject]@{ProcessId=$flow.pid; CreationDate=$flow.epoch.AddSeconds(5)
                CommandLine="Antigravity.exe $argsText"; ExecutablePath=$dummy}
        }
        function Get-NetTCPConnection {
            [pscustomobject]@{OwningProcess=$flow.pid; LocalAddress='127.0.0.1'}
        }
        function Get-Process {
            param($Name,$Id)
            if ($Name) { return $true }
            $app=[pscustomobject]@{Id=$Id; Path=$dummy; HasExited=($Id -eq 901); ExitTime=$flow.epoch}
            $app | Add-Member ScriptMethod Dispose { $flow.pid=902; $flow.version='2.40.0' }
            $app | Add-Member ScriptMethod WaitForExit { $flow.pid=0; return $true }
            $app
        }
        function Start-Process {
            param($FilePath,$ArgumentList,[switch]$PassThru)
            if ($FilePath -ne $dummy -or $flow.pid -or $flow.starts -or
                ($ArgumentList -join ' ') -ne '--remote-debugging-port=0 --remote-debugging-address=127.0.0.1') {
                throw 'Unexpected relaunch'
            }
            $flow.starts++
            $flow.pid=903
            Set-Content -LiteralPath (Join-Path $profile 'DevToolsActivePort') -Value '28470'
            [pscustomobject]@{Id=903}
        }
        $sessions=@(& $entry -AntigravityExe $dummy -Console)
        Assert-Equal ($sessions -join ',') '--port=28469 --app-pid=901,--port=28470 --app-pid=903' 'Fresh ports after update'
        Assert-Equal $flow.starts 1 'Relaunched once'
        Assert-Equal $flow.quit 1 'Requested normal exit once'
        Write-Output 'Mock update and launcher handoff passed.'
    } finally {
        $env:LOCALAPPDATA=$oldLocal
        $env:APPDATA=$oldRoaming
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
    Test-AppRestart
    Test-MonitorHandoff (Join-Path $testRoot.FullName 'handoff')
    Write-Output 'Updater tests passed: download validation, staged activation, opt-out, and state preservation.'
} finally {
    $temporary = Get-Item -LiteralPath $testRoot.FullName -ErrorAction SilentlyContinue
    if ($temporary -is [IO.DirectoryInfo] -and $temporary.Name -ceq $testRoot.Name -and
        $temporary.Parent.FullName -eq [IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd([IO.Path]::DirectorySeparatorChar) -and
        !($temporary.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        Remove-Item -LiteralPath $temporary.FullName -Recurse -Force
    }
}
