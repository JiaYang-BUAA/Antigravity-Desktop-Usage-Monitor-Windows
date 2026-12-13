#Requires -Version 7.4
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot '..\scripts\maintain-versions.ps1')

function Assert-VersionCheck($ok,[string]$message) {
    if (!$ok) { throw $message }
}

$original = $env:LOCALAPPDATA
$temp = [IO.Directory]::CreateTempSubdirectory('antigravity-version-test-')
try {
    $env:LOCALAPPDATA = $temp.FullName
    $base = Join-Path $env:LOCALAPPDATA 'Programs\AntigravityUsageMonitor'
    $receipts = Join-Path $env:LOCALAPPDATA 'AntigravityUsageMonitor\receipts'
    $archive = Join-Path $env:LOCALAPPDATA 'AntigravityUsageMonitor\backups\versions'
    $options = @{CurrentVersion='0.2.5';RollbackVersion='0.2.4'}
    $script:commands = Join-Path $base '0.2.5\scripts\..\src\monitor.mjs'
    $script:links = Join-Path $base '0.1.6\scripts\launch-hidden.vbs'
    function Get-MonitorVersionReferences { return @{Commands=$script:commands;Links=$script:links} }
    function New-ExampleInstallation([string]$Version) {
        $dir = Join-Path $base $Version
        [void][IO.Directory]::CreateDirectory((Join-Path $dir 'src'))
        [void][IO.Directory]::CreateDirectory((Join-Path $dir 'scripts'))
        Set-Content -LiteralPath (Join-Path $dir 'package.json') -Value (@{name='antigravity-usage-monitor-windows';version=$Version} | ConvertTo-Json)
        Set-Content -LiteralPath (Join-Path $dir 'package-files.json') -Value '["package-files.json","package.json","scripts/launch.ps1","src/monitor.mjs"]'
        Set-Content -LiteralPath (Join-Path $dir 'scripts/launch.ps1') -Value ('# sample launcher' * 2500)
        Set-Content -LiteralPath (Join-Path $dir 'src/monitor.mjs') -Value 'monitor'
        Set-Content -LiteralPath (Join-Path $dir '.update-ready') -Value $Version
        if ($Version -ne '0.1.1') { Write-MonitorInstallReceipt $dir }
    }
    foreach ($v in '0.2.5','0.2.4','0.1.0','0.1.1','0.1.2','0.1.3','0.1.4','0.1.5','0.1.6','0.1.7','0.1.8') {
        New-ExampleInstallation $v
    }
    $changed = Join-Path $base '0.1.2'
    Set-Content -LiteralPath (Join-Path $changed 'src/monitor.mjs') -Value 'edited'
    Write-MonitorInstallReceipt $changed
    Set-Content -LiteralPath (Join-Path $base '0.1.3\extra.txt') -Value 'keep'
    Set-Content -LiteralPath (Join-Path $base '.active-version') -Value '0.1.4'
    $script:commands += ' "' + (Join-Path $base '0.1.5\scripts\launch.ps1') + '"'
    Set-Content -LiteralPath (Join-Path $receipts '0.1.7.json') -Value '{bad'
    $outside = Join-Path $temp.FullName 'outside'
    [void][IO.Directory]::CreateDirectory($outside)
    $junction = Join-Path $base '0.1.8\extra'
    [void](New-Item -ItemType Junction -Path $junction -Target $outside)
    $protected = '0.2.5','0.2.4','0.1.1','0.1.2','0.1.3','0.1.4','0.1.5','0.1.6','0.1.7','0.1.8'
    $results = @(Invoke-MonitorMaintenance @options -Versions $protected -Apply)
    Assert-VersionCheck ($results.Count -eq $protected.Count -and $results.Status -notcontains 'archived') 'Unexpected protected version move'
    Assert-VersionCheck (!(Test-Path -LiteralPath $archive)) 'Protected versions should not create backup directory'
    [IO.Directory]::Delete($junction)
    $dry = Invoke-MonitorMaintenance @options -Versions '0.1.0'
    Assert-VersionCheck ($dry.Status -eq 'eligible' -and !(Test-Path -LiteralPath $archive)) 'Default must be read-only'
    $script:commands = ''
    $noCurrent = Invoke-MonitorMaintenance @options -Versions '0.1.0' -Apply
    Assert-VersionCheck ($noCurrent.Status -eq 'protected') 'Must require active new runtime'
    $script:commands = Join-Path $base '0.2.5\src\monitor.mjs'
    $ok = Invoke-MonitorMaintenance @options -Versions '0.1.0' -Apply -Compress
    Assert-VersionCheck ($ok.Status -eq 'archived') 'A clean, unused version should be archived'
    Assert-VersionCheck (!(Test-Path -LiteralPath (Join-Path $base '0.1.0'))) 'Original version did not move'
    Assert-VersionCheck ((Get-Content -LiteralPath (Join-Path $archive '0.1.0\src\monitor.mjs')) -ceq 'monitor') 'Archive is not restorable'
    Assert-VersionCheck ((Get-Content -LiteralPath (Join-Path $archive '0.1.0\scripts\launch.ps1')) -ceq ('# sample launcher' * 2500)) 'Compression altered script'
    "Compressed files on test volume: $($ok.CompressedFiles)"
    foreach ($v in $protected) {
        Assert-VersionCheck (Test-Path -LiteralPath (Join-Path $base $v)) "Missing protected version $v"
    }
    $rejected = $false
    try { Invoke-MonitorMaintenance @options -Versions @('0.1.2','..\unsafe') -Apply }
    catch { $rejected = $true }
    Assert-VersionCheck $rejected 'Untrusted version path should be rejected'
    'Version maintenance tests passed.'
} finally {
    $env:LOCALAPPDATA = $original
    $resolved = (Get-Item -LiteralPath $temp.FullName -Force).FullName
    if ([IO.Path]::GetDirectoryName($resolved) -eq [IO.Path]::TrimEndingDirectorySeparator([IO.Path]::GetTempPath()) -and
        [IO.Path]::GetFileName($resolved) -like 'antigravity-version-test-*') {
        Remove-Item -LiteralPath $resolved -Recurse -Force
    }
}
