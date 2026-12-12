#Requires -Version 7.4
[CmdletBinding()]
param([string]$AntigravityExe, [switch]$Console)

$ErrorActionPreference = 'Stop'
$state = Join-Path $env:LOCALAPPDATA 'AntigravityUsageMonitor'

function Get-StagedLauncher {
    $installed = Split-Path -Parent $PSScriptRoot
    $current = Split-Path -Leaf $installed
    if ($current -notmatch '^\d+\.\d+\.\d+$') { return }
    $root = Split-Path -Parent $installed
    $activeFile = Join-Path $root '.active-version'
    $active = if (Test-Path -LiteralPath $activeFile -PathType Leaf) {
        (Get-Content -LiteralPath $activeFile -Raw).Trim()
    }
    $stateFile = Join-Path $state 'monitor.json'
    $automatic = $true
    if (Test-Path -LiteralPath $stateFile -PathType Leaf) {
        try {
            $data = Get-Content -LiteralPath $stateFile -Raw | ConvertFrom-Json
            $automatic = $data.settings.autoUpdate -ne $false
        } catch { $automatic = $false }
    }
    $candidates = Get-ChildItem -LiteralPath $root -Directory |
        Where-Object {
            $_.Name -match '^\d+\.\d+\.\d+$' -and [version]$_.Name -gt [version]$current -and
            ($automatic -or $_.Name -eq $active) -and
            !(($_.Attributes) -band [IO.FileAttributes]::ReparsePoint)
        } |
        Sort-Object { [version]$_.Name } -Descending
    foreach ($candidate in $candidates) {
        $marker = Join-Path $candidate.FullName '.update-ready'
        $launcher = Join-Path $candidate.FullName 'scripts\launch.ps1'
        $runtime = Join-Path $candidate.FullName 'src\monitor.mjs'
        if ((Test-Path -LiteralPath $marker -PathType Leaf) -and
            (Get-Content -LiteralPath $marker -Raw).Trim() -eq $candidate.Name -and
            (Test-Path -LiteralPath $launcher -PathType Leaf) -and
            (Test-Path -LiteralPath $runtime -PathType Leaf)) {
            return $launcher
        }
    }
}

function Save-ActiveUpdateVersion {
    $installed = Split-Path -Parent $PSScriptRoot
    $version = Split-Path -Leaf $installed
    if ($version -notmatch '^\d+\.\d+\.\d+$') { return }
    $marker = Join-Path $installed '.update-ready'
    if (!(Test-Path -LiteralPath $marker -PathType Leaf) -or
        (Get-Content -LiteralPath $marker -Raw).Trim() -ne $version) { return }
    $activeFile = Join-Path (Split-Path -Parent $installed) '.active-version'
    $temporary = "$activeFile.$PID.tmp"
    [IO.File]::WriteAllText($temporary, $version)
    [IO.File]::Move($temporary, $activeFile, $true)
}

$stagedLauncher = $null
try { $stagedLauncher = Get-StagedLauncher }
catch { Write-Verbose 'Could not read staged updates. Using the installed launcher.' }
if ($stagedLauncher) {
    & $stagedLauncher @PSBoundParameters
    return
}

$mutex = [System.Threading.Mutex]::new($false, 'Local\AntigravityUsageMonitor-0')
$ownsMutex = $false

function Get-AntigravityMainProcess {
    @(Get-CimInstance Win32_Process -Filter "Name='Antigravity.exe'" |
        Where-Object {
            $_.ExecutablePath -eq $script:appPath -and
            $_.CommandLine -notmatch '(?:^|\s)--(?:type|import)(?:=|\s)'
        })
}

function Resolve-Antigravity {
    $candidates = @(
        $AntigravityExe
        (Join-Path $env:LOCALAPPDATA 'Programs\antigravity\Antigravity.exe')
        (Join-Path $env:ProgramFiles 'Antigravity\Antigravity.exe')
    )
    foreach ($candidate in $candidates) {
        if ($candidate -and (Test-Path -LiteralPath $candidate -PathType Leaf)) {
            return (Resolve-Path -LiteralPath $candidate).ProviderPath
        }
    }
    throw '找不到 Antigravity.exe。可以用 -AntigravityExe 指定安装位置。'
}

function Get-VerifiedDebugPort([int]$OwnerId) {
    $portFile = Join-Path $env:APPDATA 'Antigravity\DevToolsActivePort'
    if (!(Test-Path -LiteralPath $portFile -PathType Leaf)) { return $null }
    $portLine = Get-Content -LiteralPath $portFile -TotalCount 1
    $candidatePort = 0
    if (!([int]::TryParse($portLine, [ref]$candidatePort)) -or $candidatePort -lt 1 -or $candidatePort -gt 65535) {
        return $null
    }
    $listeners = @(Get-NetTCPConnection -State Listen -LocalPort $candidatePort -ErrorAction SilentlyContinue)
    if (!$listeners -or @($listeners | Where-Object {
        $_.OwningProcess -ne $OwnerId -or $_.LocalAddress -notin '127.0.0.1','::1'
    }).Count -or !@($listeners | Where-Object LocalAddress -EQ '127.0.0.1').Count) {
        return $null
    }
    return $candidatePort
}

try {
    try { $ownsMutex = $mutex.WaitOne(0) }
    catch [System.Threading.AbandonedMutexException] { $ownsMutex = $true }
    if (!$ownsMutex) {
        Start-Process -FilePath (Resolve-Antigravity)
        return
    }

    $node = (Get-Command node.exe -ErrorAction Stop).Source
    $version = & $node -p 'process.versions.node'
    if ([version]$version -lt [version]'22.13.0') { throw '需要 Node.js 22.13 或更高版本。' }
    $appPath = Resolve-Antigravity
    while ($true) {
        $main = Get-AntigravityMainProcess
        if ($main.Count -gt 1) { throw '检测到多个 Antigravity 主进程。请从托盘正常退出后再启动监视栏。' }
        if ($main.Count -eq 1) {
            if ($main[0].CommandLine -notmatch '(?:^|\s)--remote-debugging-port=0(?:\s|$)') {
                throw '请从托盘右键正常退出正在运行的 Antigravity，再打开 Antigravity Usage Monitor 快捷方式。'
            }
            $appId = [int]$main[0].ProcessId
        }
        else {
            $app = Start-Process -FilePath $appPath -ArgumentList @(
                '--remote-debugging-port=0','--remote-debugging-address=127.0.0.1'
            ) -PassThru
            $appId = $app.Id
        }

        $deadline = [datetime]::UtcNow.AddSeconds(45)
        do {
            $port = Get-VerifiedDebugPort $appId
            if ($port) { break }
            if (!(Get-Process -Id $appId -ErrorAction SilentlyContinue)) { throw 'Antigravity 启动窗口已退出。' }
            Start-Sleep -Milliseconds 700
        } while ([datetime]::UtcNow -lt $deadline)
        if (!$port) { throw '未找到当前 Antigravity 主进程持有的本机调试端口。' }

        # Keep a handle to the actual process. The PID may be reused during an update.
        $observed = Get-Process -Id $appId -ErrorAction SilentlyContinue
        if ($observed) { [void]$observed.Handle }
        $appVersion = (Get-Item -LiteralPath $appPath).VersionInfo.FileVersion
        try { Save-ActiveUpdateVersion }
        catch { Write-Verbose 'Could not remember the active update version.' }
        New-Item -ItemType Directory -Path $state -Force | Out-Null
        $entry = Join-Path $PSScriptRoot '..\src\monitor.mjs'
        $log = Join-Path $state 'monitor.log'
        $previousNoProxy = $env:NO_PROXY
        $previousUpdaterShell = $env:ANTIGRAVITY_MONITOR_PWSH
        try {
            $env:NO_PROXY = (@('127.0.0.1', $previousNoProxy) | Where-Object { $_ }) -join ','
            $env:ANTIGRAVITY_MONITOR_PWSH = [Environment]::ProcessPath
            if ($Console) {
                & $node --no-warnings $entry "--port=$port" "--app-pid=$appId"
            } else {
                & $node --no-warnings $entry "--port=$port" "--app-pid=$appId" *> $log
            }
            if ($LASTEXITCODE) { throw "监视器已退出。诊断记录位于 $log" }
        } finally {
            $env:NO_PROXY = $previousNoProxy
            $env:ANTIGRAVITY_MONITOR_PWSH = $previousUpdaterShell
        }

        if (!$observed -or !$observed.HasExited -or !$appVersion) { break }
        $since = $observed.ExitTime.AddSeconds(-2)
        $observed.Dispose()
        # A manual shortcut launch must still work while the installer is running.
        $mutex.ReleaseMutex()
        $ownsMutex = $false
        . (Join-Path $PSScriptRoot 'recover-update.ps1')
        $candidate = Wait-UpdateRestart $appVersion $since
        if (!$candidate) { break }
        try { $ownsMutex = $mutex.WaitOne(0) }
        catch [System.Threading.AbandonedMutexException] { $ownsMutex = $true }
        if (!$ownsMutex) { break }
        $replacement = Get-Process -Id $candidate.ProcessId -ErrorAction SilentlyContinue
        if (!$replacement -or $replacement.Path -ne $appPath) { break }
        if ($candidate.CommandLine -match '(?:^|\s)--remote-debugging-port=0(?:\s|$)') { continue }
        $result = Invoke-UpdateRecovery $candidate $replacement $since $appVersion
        Add-Content -LiteralPath (Join-Path $state 'recovery.log') -Value "$(Get-Date -Format s) $result" -ErrorAction SilentlyContinue
        if ($result -ne 'restart') { break }
    }
}
catch {
    if ($Console) { Write-Error $_; exit 1 }
    $notice = New-Object -ComObject WScript.Shell
    [void]$notice.Popup($_.Exception.Message, 0, 'Antigravity Usage Monitor', 48)
    exit 1
}
finally {
    if ($ownsMutex) { $mutex.ReleaseMutex() }
    $mutex.Dispose()
}
