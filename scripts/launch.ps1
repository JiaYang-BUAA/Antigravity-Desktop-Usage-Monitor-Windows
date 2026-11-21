#Requires -Version 7.4
[CmdletBinding()]
param([string]$AntigravityExe, [switch]$Console)

$ErrorActionPreference = 'Stop'
$state = Join-Path $env:LOCALAPPDATA 'AntigravityUsageMonitor'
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

    New-Item -ItemType Directory -Path $state -Force | Out-Null
    $entry = Join-Path $PSScriptRoot '..\src\monitor.mjs'
    $log = Join-Path $state 'monitor.log'
    $previousNoProxy = $env:NO_PROXY
    try {
        $env:NO_PROXY = (@('127.0.0.1', $previousNoProxy) | Where-Object { $_ }) -join ','
        if ($Console) {
            & $node --no-warnings $entry "--port=$port" "--app-pid=$appId"
        } else {
            & $node --no-warnings $entry "--port=$port" "--app-pid=$appId" *> $log
        }
        if ($LASTEXITCODE) { throw "监视器已退出。诊断记录位于 $log" }
    } finally {
        $env:NO_PROXY = $previousNoProxy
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
