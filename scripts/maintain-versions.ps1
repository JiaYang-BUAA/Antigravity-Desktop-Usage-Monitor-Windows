#Requires -Version 7.4
# Dot-source only. The launcher checks that a new worker mounted before archiving.
# An absent receipt, local edit, unknown file or inaccessible path protects the installation.
function Test-MonitorPlainPath([string]$Path) {
    $item = [IO.DirectoryInfo]::new([IO.Path]::GetFullPath($Path))
    while ($item) {
        if ($item.LinkTarget -or ($item.Exists -and ($item.Attributes -band [IO.FileAttributes]::ReparsePoint))) { return $false }
        $item = $item.Parent
    }
    return $true
}

function Get-MonitorVersionFiles([string]$Directory) {
    $ErrorActionPreference = 'Stop'
    if (!(Test-MonitorPlainPath $Directory)) { throw 'Linked path' }
    $root = Get-Item -LiteralPath $Directory -Force
    if ($root -isnot [IO.DirectoryInfo]) { throw 'Expected a directory' }
    $files = @{}
    $dirs = [Collections.Generic.Queue[IO.DirectoryInfo]]::new()
    $dirs.Enqueue($root)
    $size = 0L
    while ($dirs.Count) {
        $folder = $dirs.Dequeue()
        $entries = @($folder.EnumerateFileSystemInfos())
        if (!$entries.Length) { throw 'Empty directory' }
        foreach ($item in $entries) {
            if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint -or $item.LinkType) { throw 'Linked file' }
            $key = [IO.Path]::GetRelativePath($Directory, $item.FullName).Replace('\','/')
            if ($key -cne '.update-ready' -and $item.Name -cnotmatch '^[A-Za-z0-9][A-Za-z0-9_.-]*$') { throw 'Unexpected path' }
            if ($item -is [IO.DirectoryInfo]) { $dirs.Enqueue($item); continue }
            $size += $item.Length
            if ($size -gt 64MB -or $files.Count -ge 256) { throw 'Unexpected package size' }
            $files.Add($key,(Get-FileHash -LiteralPath $item.FullName -Algorithm SHA256).Hash)
        }
    }
    $package = Get-Content -LiteralPath (Join-Path $Directory 'package.json') -Raw | ConvertFrom-Json
    $manifest = Get-Content -LiteralPath (Join-Path $Directory 'package-files.json') -Raw | ConvertFrom-Json -NoEnumerate
    if ($package.name -cne 'antigravity-usage-monitor-windows' -or $package.version -cne $root.Name -or
        $manifest -isnot [array] -or $manifest -notcontains 'src/monitor.mjs' -or $manifest -notcontains 'scripts/launch.ps1') {
        throw 'Invalid monitor package'
    }
    $expected = [Collections.Generic.HashSet[string]]::new([StringComparer]::Ordinal)
    foreach ($name in $manifest) {
        if ($name -isnot [string] -or $name -eq '.update-ready' -or !$expected.Add($name)) { throw 'Unexpected manifest' }
    }
    if ($files.ContainsKey('.update-ready')) {
        if ([IO.File]::ReadAllText((Join-Path $Directory '.update-ready')).Trim() -cne $root.Name) { throw 'Invalid marker' }
        [void]$expected.Add('.update-ready')
    }
    if (!$expected.SetEquals([string[]]$files.Keys)) { throw 'File list differs from manifest' }
    return $files
}

function Write-MonitorInstallReceipt([string]$Directory) {
    # Called only on a fresh install. Never adopt existing files or overwrite earlier proof.
    $ErrorActionPreference = 'Stop'
    $version = Split-Path -Leaf $Directory
    $base = Join-Path $env:LOCALAPPDATA 'Programs\AntigravityUsageMonitor'
    if ($version -notmatch '^\d+\.\d+\.\d+$' -or $Directory -ne (Join-Path $base $version)) { return }
    $receipts = Join-Path $env:LOCALAPPDATA 'AntigravityUsageMonitor\receipts'
    if (!(Test-MonitorPlainPath $receipts)) { return }
    $file = Join-Path $receipts "$version.json"
    if (Test-Path -LiteralPath $file) { return }
    $proof = Get-MonitorVersionFiles $Directory
    [void][IO.Directory]::CreateDirectory($receipts)
    $stream = [IO.File]::Open($file,'CreateNew','Write','None')
    try { $stream.Write([Text.Encoding]::UTF8.GetBytes(($proof | ConvertTo-Json -Compress))) }
    finally { $stream.Dispose() }
}

function Get-MonitorVersionReferences {
    $ErrorActionPreference = 'Stop'
    $processes = Get-CimInstance Win32_Process -Filter "Name='node.exe' OR Name='pwsh.exe' OR Name='powershell.exe' OR Name='wscript.exe'" -Property CommandLine
    $commands = ($processes.CommandLine -join [Environment]::NewLine).Replace('/','\')
    $shell = New-Object -ComObject WScript.Shell
    $links = foreach ($special in 'DesktopDirectory','CommonDesktopDirectory','Startup','CommonStartup') {
        $folder = [Environment]::GetFolderPath($special)
        if (!$folder) { continue }
        foreach ($file in Get-ChildItem -LiteralPath $folder -File -Filter '*.lnk' -Force) {
            $link = $shell.CreateShortcut($file.FullName)
            $link.TargetPath
            $link.Arguments
            $link.WorkingDirectory
        }
    }
    return @{Commands=$commands; Links=($links -join [Environment]::NewLine).Replace('/','\')}
}

function Invoke-MonitorMaintenance {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory)][ValidatePattern('^\d+\.\d+\.\d+$')][string]$CurrentVersion,
        [Parameter(Mandatory)][ValidatePattern('^\d+\.\d+\.\d+$')][string]$RollbackVersion,
        [Parameter(Mandatory)][ValidatePattern('^\d+\.\d+\.\d+$')][string[]]$Versions,
        [switch]$Apply,
        [switch]$Compress
    )
    $ErrorActionPreference = 'Stop'
    $base = Join-Path $env:LOCALAPPDATA 'Programs\AntigravityUsageMonitor'
    $backup = Join-Path $env:LOCALAPPDATA 'AntigravityUsageMonitor\backups\versions'
    $receipts = Join-Path $env:LOCALAPPDATA 'AntigravityUsageMonitor\receipts'
    if ([version]$RollbackVersion -ge [version]$CurrentVersion -or !(Test-MonitorPlainPath $base) -or
        !(Test-MonitorPlainPath $backup) -or !(Test-MonitorPlainPath $receipts)) { throw 'Unsafe version maintenance request' }
    foreach ($v in $CurrentVersion,$RollbackVersion) {
        $null = Get-MonitorVersionFiles (Join-Path $base $v)
    }
    foreach ($v in $Versions) {
        $result = [pscustomobject]@{ Version=$v; Status='protected'; CompressedFiles=0 }
        try {
            if ([version]$v -ge [version]$RollbackVersion) { continue }
            $folder = Join-Path $base $v
            $target = Join-Path $backup $v
            $file = Join-Path $receipts "$v.json"
            if (Test-Path -LiteralPath $target) { continue }
            if (!(Test-Path -LiteralPath $file -PathType Leaf)) { $result.Status = 'no-receipt'; continue }
            $receipt = Get-Item -LiteralPath $file -Force
            if ($receipt.LinkType -or ($receipt.Attributes -band [IO.FileAttributes]::ReparsePoint) -or $receipt.Length -gt 1MB) { continue }
            $hashes = Get-Content -LiteralPath $file -Raw | ConvertFrom-Json -AsHashtable
            $files = Get-MonitorVersionFiles $folder
            if ($hashes.Count -ne $files.Count) { continue }
            foreach ($name in $files.Keys) {
                if ($hashes[$name] -cne $files[$name]) { throw 'Modified installation' }
            }
            $active = Join-Path $base '.active-version'
            if (Test-Path -LiteralPath $active) {
                $marker = Get-Item -LiteralPath $active -Force
                if ($marker.LinkType -or $marker.Length -gt 256) { continue }
                $pinned = [IO.File]::ReadAllText($active).Trim()
                if ($pinned -notmatch '^\d+\.\d+\.\d+$' -or $pinned -eq $v) { continue }
            }
            $refs = Get-MonitorVersionReferences
            $runtime = Join-Path $base "$CurrentVersion\scripts\..\src\monitor.mjs"
            if (!$refs.Commands.Contains($runtime,'OrdinalIgnoreCase') -and
                !$refs.Commands.Contains([IO.Path]::GetFullPath($runtime),'OrdinalIgnoreCase')) { continue }
            if ($refs.Commands.Contains($folder + '\','OrdinalIgnoreCase') -or
                $refs.Links.Contains($folder + '\','OrdinalIgnoreCase') -or
                $refs.Links.Split([Environment]::NewLine) -contains $folder) { continue }
            $result.Status = 'eligible'
            if (!$Apply) { continue }
            # Atomic same-volume rename. No recursive delete, no overwrite and no ZIP extraction.
            [void][IO.Directory]::CreateDirectory($backup)
            if (!(Test-MonitorPlainPath $backup) -or !(Test-MonitorPlainPath $folder)) { throw 'Linked path' }
            [IO.Directory]::Move($folder,$target)
            $result.Status = 'archived'
            # Windows transparently decompresses these files. Never remove the originals.
            if ($Compress) {
                try {
                    $verified = Get-MonitorVersionFiles $target
                    $paths = @(foreach ($name in $verified.Keys) {
                        if ($verified[$name] -cne $files[$name] -or $name -notmatch '\.(ps1|js|mjs|md)$') { continue }
                        $path = Join-Path $target $name
                        if ([IO.FileInfo]::new($path).Length -ge 16KB) { $path }
                    })
                    if ($paths.Count) {
                        $compact = Join-Path ([Environment]::SystemDirectory) 'compact.exe'
                        & $compact /C /Q @paths *> $null
                        foreach ($path in $paths) {
                            if ([IO.File]::GetAttributes($path) -band [IO.FileAttributes]::Compressed) { $result.CompressedFiles++ }
                        }
                    }
                } catch { Write-Verbose 'NTFS compression unavailable. The archived version is still intact.' }
            }
        } catch { $result.Status = 'skipped' }
        finally { $result }
    }
}
