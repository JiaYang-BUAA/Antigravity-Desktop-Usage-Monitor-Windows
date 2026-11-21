#Requires -Version 7.4
[CmdletBinding()]
param([string]$OutputDirectory = (Join-Path $PSScriptRoot '..\dist'))

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$package = Get-Content -LiteralPath (Join-Path $root 'package.json') -Raw | ConvertFrom-Json
if ($package.version -notmatch '^\d+\.\d+\.\d+$') { throw 'Expected a release version in package.json' }

$files = Get-Content -LiteralPath (Join-Path $root 'package-files.json') -Raw | ConvertFrom-Json
foreach ($entry in $files) {
    if ($entry -notmatch '^(?:[a-zA-Z0-9][a-zA-Z0-9._-]*/)*[a-zA-Z0-9][a-zA-Z0-9._-]*$' -or
        !(Test-Path -LiteralPath (Join-Path $root $entry) -PathType Leaf)) {
        throw "Invalid or missing package entry $entry"
    }
}
New-Item -ItemType Directory -Path $OutputDirectory -Force | Out-Null
$output = (Resolve-Path -LiteralPath $OutputDirectory).ProviderPath
$name = "antigravity-usage-monitor-windows-$($package.version).zip"
$archivePath = Join-Path $output $name
$partial = Join-Path $output "$name.$PID.tmp"
$archive = [IO.Compression.ZipFile]::Open($partial, [IO.Compression.ZipArchiveMode]::Create)
try {
    foreach ($entry in $files) {
        [void][IO.Compression.ZipFileExtensions]::CreateEntryFromFile(
            $archive, (Join-Path $root $entry), $entry, [IO.Compression.CompressionLevel]::Optimal)
    }
} finally {
    $archive.Dispose()
}
Move-Item -LiteralPath $partial -Destination $archivePath -Force
$sha256 = (Get-FileHash -LiteralPath $archivePath -Algorithm SHA256).Hash.ToLowerInvariant()
$checksum = "$archivePath.sha256"
Set-Content -LiteralPath $checksum -Value "$sha256  $name" -Encoding ascii
[pscustomobject]@{ Archive=$archivePath; Checksum=$checksum; SHA256=$sha256 }
