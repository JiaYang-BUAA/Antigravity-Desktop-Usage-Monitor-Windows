#Requires -Version 7.4
[CmdletBinding()]
param(
    [string]$InstallRoot = (Join-Path $env:LOCALAPPDATA 'Programs\AntigravityUsageMonitor'),
    [switch]$SkipShortcut
)

$ErrorActionPreference = 'Stop'
$package = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'package.json') -Raw | ConvertFrom-Json
$node = (Get-Command node.exe -ErrorAction Stop).Source
$nodeVersion = & $node -p 'process.versions.node'
if ([version]$nodeVersion -lt [version]'22.13.0') { throw '需要 Node.js 22.13 或更高版本。' }
$destination = Join-Path $InstallRoot $package.version
$fresh = !(Test-Path -LiteralPath $destination)

$files = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'package-files.json') -Raw | ConvertFrom-Json
foreach ($relative in $files) {
    if ($relative -notmatch '^(?:[a-zA-Z0-9][a-zA-Z0-9._-]*/)*[a-zA-Z0-9][a-zA-Z0-9._-]*$') {
        throw "安装文件路径无效 $relative"
    }
    if (!(Test-Path -LiteralPath (Join-Path $PSScriptRoot $relative) -PathType Leaf)) {
        throw "安装文件缺失 $relative"
    }
}
foreach ($relative in $files) {
    $target = Join-Path $destination $relative
    New-Item -ItemType Directory -Path (Split-Path -Parent $target) -Force | Out-Null
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot $relative) -Destination $target -Force
}

if ($fresh) {
    # Allow older pinned launchers to discover this completed local install.
    # The active version is recorded by its own launcher when first used.
    if (!$SkipShortcut -and $InstallRoot -eq (Join-Path $env:LOCALAPPDATA 'Programs\AntigravityUsageMonitor')) {
        [IO.File]::WriteAllText((Join-Path $destination '.update-ready'), $package.version)
    }
    try {
        . (Join-Path $PSScriptRoot 'scripts\maintain-versions.ps1')
        Write-MonitorInstallReceipt -Directory $destination
    } catch { Write-Verbose 'Install receipt unavailable. This version will be protected.' }
}
$shortcutPath = $null
if (!$SkipShortcut) {
    $shell = New-Object -ComObject WScript.Shell
    $desktop = [Environment]::GetFolderPath('Desktop')
    $shortcutPath = Join-Path $desktop 'Antigravity Usage Monitor.lnk'
    $shortcut = $shell.CreateShortcut($shortcutPath)
    $shortcut.TargetPath = Join-Path $env:SystemRoot 'System32\wscript.exe'
    $pwsh = Join-Path $env:ProgramFiles 'PowerShell\7\pwsh.exe'
    if (!(Test-Path -LiteralPath $pwsh -PathType Leaf)) { $pwsh = (Get-Process -Id $PID).Path }
    $hidden = Join-Path $destination 'scripts\launch-hidden.vbs'
    $shortcut.Arguments = '"' + $hidden + '" "' + $pwsh + '"'
    $shortcut.WorkingDirectory = $destination
    $shortcut.Description = 'Open Antigravity with its usage monitor'
    $appIcon = Join-Path $env:LOCALAPPDATA 'Programs\antigravity\Antigravity.exe'
    if (Test-Path -LiteralPath $appIcon -PathType Leaf) { $shortcut.IconLocation = "$appIcon,0" }
    $shortcut.Save()
}
[pscustomobject]@{Version=$package.version; Installed=$destination; Shortcut=$shortcutPath}
