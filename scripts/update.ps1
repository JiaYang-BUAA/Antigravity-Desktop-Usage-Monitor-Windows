#Requires -Version 7.4
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$InstallRoot,
    [Parameter(Mandatory)][ValidatePattern('^[0-9]+\.[0-9]+\.[0-9]+$')][string]$CurrentVersion
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$repo = 'JiaYang-BUAA/Antigravity-Desktop-Usage-Monitor-Windows'
$maxDownloadBytes = 20MB
$maxExpandedBytes = 64MB
$maxEntries = 256
$required = @(
    'package.json', 'package-files.json', 'scripts/launch.ps1', 'scripts/update.ps1',
    'src/monitor.mjs', 'assets/monitor.js', 'assets/placement.js'
)

function Test-ReleasePath([string]$Path) {
    if ($Path -cnotmatch '^(?:[a-zA-Z0-9][a-zA-Z0-9._-]*/)*[a-zA-Z0-9][a-zA-Z0-9._-]*$') { return $false }
    foreach ($part in $Path.Split('/')) {
        if ($part.EndsWith('.') -or $part -match '^(?:CON|PRN|AUX|NUL|COM[0-9]|LPT[0-9])(?:\.|$)') { return $false }
    }
    return $true
}

function Test-ReadyUpdate([string]$Path, [string]$Version) {
    $directory = Get-Item -LiteralPath $Path -ErrorAction SilentlyContinue
    if ($directory -isnot [IO.DirectoryInfo] -or ($directory.Attributes -band [IO.FileAttributes]::ReparsePoint)) { return $false }
    foreach ($relative in $required) {
        if (!(Test-Path -LiteralPath (Join-Path $Path $relative) -PathType Leaf)) { return $false }
    }
    $marker = Join-Path $Path '.update-ready'
    return (Test-Path -LiteralPath $marker -PathType Leaf) -and
        ((Get-Content -LiteralPath $marker -Raw).Trim() -ceq $Version)
}

function Expand-VerifiedPackage([string]$ZipPath, [string]$PayloadPath, [string]$Version) {
    $zip = [IO.Compression.ZipFile]::OpenRead($ZipPath)
    $entryPaths = [Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
    try {
        if ($zip.Entries.Count -gt $maxEntries) { throw 'Update archive contains too many files.' }
        $totalSize = 0L
        foreach ($entry in $zip.Entries) {
            $unixType = ($entry.ExternalAttributes -shr 16) -band 0xf000
            if (!(Test-ReleasePath $entry.FullName) -or !$entryPaths.Add($entry.FullName) -or
                $unixType -notin 0,0x8000 -or ($entry.ExternalAttributes -band [int][IO.FileAttributes]::ReparsePoint)) {
                throw 'Update archive contains an unsafe or duplicate entry.'
            }
            $totalSize += $entry.Length
            if ($totalSize -gt $maxExpandedBytes) { throw 'Update archive exceeds the expanded size limit.' }
        }
        foreach ($relative in $required) {
            if (!$entryPaths.Contains($relative)) { throw "Update archive is missing $relative." }
        }
        [IO.Compression.ZipFileExtensions]::ExtractToDirectory($zip, $PayloadPath)
    } finally { $zip.Dispose() }

    $manifest = Get-Content -LiteralPath (Join-Path $PayloadPath 'package-files.json') -Raw | ConvertFrom-Json -NoEnumerate
    if ($manifest -isnot [array] -or $manifest.Count -ne $entryPaths.Count) { throw 'Invalid update package manifest.' }
    $listed = [Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
    foreach ($relative in $manifest) {
        if ($relative -isnot [string] -or !(Test-ReleasePath $relative) -or !$listed.Add($relative)) {
            throw 'Invalid update package manifest path.'
        }
    }
    if (!$entryPaths.SetEquals($listed)) { throw 'Update archive does not match its manifest.' }
    $package = Get-Content -LiteralPath (Join-Path $PayloadPath 'package.json') -Raw | ConvertFrom-Json
    if ($package.name -cne 'antigravity-usage-monitor-windows' -or $package.version -cne $Version) {
        throw 'Update package name or version does not match the release.'
    }
}

$current = [version]$CurrentVersion
$root = Get-Item -LiteralPath $InstallRoot
if ($root -isnot [IO.DirectoryInfo]) { throw 'Update install root is not a directory.' }
$network = @{
    UserAgent = 'AntigravityUsageMonitor'
    ConnectionTimeoutSeconds = 10
    OperationTimeoutSeconds = 15
}
$response = Invoke-WebRequest @network -MaximumRedirection 0 -SkipHttpErrorCheck -Uri "https://api.github.com/repos/$repo/releases/latest" -Headers @{
    Accept = 'application/vnd.github+json'
    'X-GitHub-Api-Version' = '2022-11-28'
}
if ($response.StatusCode -eq 429 -or ($response.StatusCode -eq 403 -and
    (($response.Headers['X-RateLimit-Remaining'] -join '') -eq '0' -or $response.Headers['Retry-After']))) {
    $now = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
    $retryAt = $now + 60
    $reset = $response.Headers['X-RateLimit-Reset'] -join ''
    $delay = $response.Headers['Retry-After'] -join ''
    if ($reset -match '^\d{1,11}$') { $retryAt = [Math]::Max($retryAt, [long]$reset + 2) }
    if ($delay -match '^\d{1,8}$') { $retryAt = [Math]::Max($retryAt, $now + [long]$delay) }

    # The official redirect can confirm the installed version. Downloads still
    # require the API's exact asset URL, size and SHA-256 below.
    $latest = $null
    try {
        $latest = Invoke-WebRequest @network -Method Head -Uri "https://github.com/$repo/releases/latest" `
            -MaximumRedirection 0 -SkipHttpErrorCheck -ErrorAction SilentlyContinue
    } catch { Write-Verbose 'GitHub release page unavailable.' }
    if ($latest.StatusCode -in 301,302,307,308 -and
        ($latest.Headers.Location -join '') -ceq "https://github.com/$repo/releases/tag/v$CurrentVersion") {
        '{"status":"current"}'
    } else {
        @{status = 'rate-limited'; nextCheckAt = $retryAt * 1000L} | ConvertTo-Json -Compress
    }
    return
}
if ($response.StatusCode -ne 200) { throw 'Could not retrieve GitHub release metadata.' }
$release = $response.Content | ConvertFrom-Json
if ($release.draft -ne $false -or $release.prerelease -ne $false -or $release.tag_name -cnotmatch '^v([0-9]+\.[0-9]+\.[0-9]+)$') {
    throw 'Expected a stable GitHub release.'
}
$version = $Matches[1]
if ([version]$version -le $current) { '{"status":"current"}'; return }

$assetName = "antigravity-usage-monitor-windows-$version.zip"
$assetUrl = "https://github.com/$repo/releases/download/v$version/$assetName"
$assets = @($release.assets | Where-Object name -CEQ $assetName)
if ($assets.Count -ne 1) { throw 'Expected exactly one Windows update archive.' }
$asset = $assets[0]
if ($asset.state -cne 'uploaded' -or $asset.browser_download_url -cne $assetUrl -or
    ($asset.size -isnot [int] -and $asset.size -isnot [long]) -or $asset.size -le 0 -or $asset.size -gt $maxDownloadBytes -or
    $asset.digest -cnotmatch '^sha256:([0-9a-f]{64})$') {
    throw 'Invalid GitHub update archive metadata.'
}
$digest = $Matches[1]
$destination = Join-Path $root.FullName $version
$ready = @{status = 'ready'; version = $version} | ConvertTo-Json -Compress
if (Test-ReadyUpdate $destination $version) { $ready; return }
if (Test-Path -LiteralPath $destination) { throw 'The update destination already exists.' }

$stageName = '.update-' + [guid]::NewGuid().ToString('N')
$stage = Join-Path $root.FullName $stageName
[void][IO.Directory]::CreateDirectory($stage)
try {
    $archivePath = Join-Path $stage $assetName
    Invoke-WebRequest @network -MaximumRedirection 4 -Uri $assetUrl -OutFile $archivePath
    if ((Get-Item -LiteralPath $archivePath).Length -ne $asset.size -or
        (Get-FileHash -LiteralPath $archivePath -Algorithm SHA256).Hash.ToLowerInvariant() -cne $digest) {
        throw 'Update archive size or SHA-256 does not match GitHub.'
    }
    $payloadPath = Join-Path $stage 'payload'
    Expand-VerifiedPackage $archivePath $payloadPath $version
    Set-Content -LiteralPath (Join-Path $payloadPath '.update-ready') -Value $version -Encoding ascii
    $created = $false
    try { [IO.Directory]::Move($payloadPath, $destination); $created = $true }
    catch [IO.IOException] {
        if (!(Test-ReadyUpdate $destination $version)) { throw }
    }
    if ($created -and (Test-Path -LiteralPath (Join-Path $PSScriptRoot 'maintain-versions.ps1'))) {
        try {
            . (Join-Path $PSScriptRoot 'maintain-versions.ps1')
            Write-MonitorInstallReceipt -Directory $destination
        } catch { Write-Verbose 'Install receipt unavailable. This version will be protected.' }
    }
    $ready
} finally {
    $temporary = Get-Item -LiteralPath $stage -ErrorAction SilentlyContinue
    if ($temporary -is [IO.DirectoryInfo] -and $temporary.Name -ceq $stageName -and
        $temporary.Parent.FullName -eq $root.FullName -and !($temporary.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        Remove-Item -LiteralPath $temporary.FullName -Recurse -Force
    }
}
