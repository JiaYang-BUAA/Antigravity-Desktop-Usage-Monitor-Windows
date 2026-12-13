# Loaded by launch.ps1 only after a monitored Antigravity process exits.
function Test-UpdateRestart($Candidate, [datetime]$Since, [string]$PreviousVersion) {
    # Reject protocol links, ordinary launches, children, and unrelated instances.
    if (!$Candidate -or $Candidate.ExecutablePath -ne $script:appPath -or
        $Candidate.CreationDate -lt $Since -or
        $Candidate.CommandLine -notmatch '^\s*(?:"[^"]+"|\S+)\s+--updated\s*$') { return $false }
    $version = (Get-Item -LiteralPath $script:appPath).VersionInfo.FileVersion
    return ($PreviousVersion -and $version -and $version -ne $PreviousVersion)
}

function Wait-UpdateRestart([string]$PreviousVersion, [datetime]$Since, [int]$Seconds = 90) {
    $timer = [Diagnostics.Stopwatch]::StartNew()
    do {
        if (Get-Process -Name Antigravity -ErrorAction SilentlyContinue) {
            $apps = @(Get-AntigravityMainProcess)
            if ($apps.Count -gt 1) { return }
            if ($apps.Count -eq 1) {
                if ($apps[0].CreationDate -ge $Since -and
                    ($apps[0].CommandLine -match '(?:^|\s)--remote-debugging-port=0(?:\s|$)' -or
                     (Test-UpdateRestart $apps[0] $Since $PreviousVersion))) { return $apps[0] }
                return
            }
        }
        if ($timer.Elapsed.TotalSeconds -ge $Seconds) { return }
        Start-Sleep -Milliseconds 900
    } while ($true)
}

function Test-LocalAgentIdle {
    # Read only the activity flag. Unknown schema, busy DB or missing profile: do not close the app.
    $check = @'
const { DatabaseSync } = require('node:sqlite');
const file = require('node:path').join(require('node:os').homedir(), '.gemini', 'antigravity', 'conversation_summaries.db');
const db = new DatabaseSync(file, {readOnly: true});
const busy = db.prepare("SELECT 1 FROM conversation_summaries WHERE status IS NOT 'CASCADE_RUN_STATUS_IDLE' OR not_fully_idle IS NOT 0 LIMIT 1").get();
db.close();
console.log(busy ? 'busy' : 'idle');
'@
    $result = & $node --no-warnings -e $check 2>$null
    return ($LASTEXITCODE -eq 0 -and $result -ceq 'idle')
}

function Initialize-TrayAccess {
    if ('MonitorTray' -as [type]) { return }
    Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
    Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class MonitorTray {
    [DllImport("user32.dll", CharSet=CharSet.Unicode)]
    static extern IntPtr FindWindowEx(IntPtr parent, IntPtr after, string name, string title);
    [DllImport("user32.dll")]
    static extern uint GetWindowThreadProcessId(IntPtr window, out uint owner);
    [DllImport("user32.dll")]
    static extern bool PostMessage(IntPtr window, uint message, IntPtr arg, IntPtr data);
    public static IntPtr Find(uint pid) {
        IntPtr h = IntPtr.Zero;
        while ((h = FindWindowEx(IntPtr.Zero,h,"Electron_NotifyIconHostWindow",null)) != IntPtr.Zero) {
            uint owner;
            GetWindowThreadProcessId(h, out owner);
            if (owner == pid) return h;
        }
        return IntPtr.Zero;
    }
    // Electron NotifyIconHost uses WM_APP+1 and 3 for its first tray icon.
    // Request only its context menu. UI Automation verifies the actual actions.
    public static bool Menu(uint pid) {
        var h = Find(pid);
        return h != IntPtr.Zero && PostMessage(h,0x8001,(IntPtr)3,(IntPtr)0x0204);
    }
    public static void Dismiss(IntPtr h, uint pid) {
        uint owner;
        GetWindowThreadProcessId(h, out owner);
        if (owner == pid) PostMessage(h,0x100,(IntPtr)27,(IntPtr)1);
    }
}
'@
}

function Request-IdleAppExit([Diagnostics.Process]$Process) {
    if ($Process.HasExited -or $Process.Path -ne $script:appPath -or !(Test-LocalAgentIdle)) { return $false }
    Initialize-TrayAccess
    $id = $Process.Id
    if ([MonitorTray]::Find($id) -eq [IntPtr]::Zero) {
        # A missing tray can also mean it hasn't finished loading yet.
        $storage = Join-Path $env:APPDATA 'Antigravity\app_storage.json'
        $background = (Get-Content -LiteralPath $storage -Raw | ConvertFrom-Json -AsHashtable).runInBackground
        if ($null -ne $background -and "$background" -ne 'false') { return $false }
        $Process.Refresh()
        return (!$Process.HasExited -and $Process.CloseMainWindow())
    }

    $ae = [Windows.Automation.AutomationElement]
    $root = $ae::RootElement
    $children = [Windows.Automation.TreeScope]::Children
    $condition = [Windows.Automation.PropertyCondition]::new($ae::ProcessIdProperty, $id)
    $before = @($root.FindAll($children,$condition) | ForEach-Object { $_.Current.NativeWindowHandle })
    if ($Process.HasExited -or ![MonitorTray]::Menu($id)) { return $false }
    $items = [Windows.Automation.PropertyCondition]::new($ae::ControlTypeProperty, [Windows.Automation.ControlType]::MenuItem)
    for ($attempt=0; $attempt -lt 14; $attempt++) {
        Start-Sleep -Milliseconds 150
        foreach ($window in $root.FindAll($children,$condition)) {
            $handle = $window.Current.NativeWindowHandle
            if (!$handle -or $before -contains $handle) { continue }
            $entries = @($window.FindAll([Windows.Automation.TreeScope]::Descendants,$items) |
                Where-Object { $_.Current.ProcessId -eq $id })
            if (!$entries -or $entries.Current.Name -cnotcontains 'Open Antigravity') { continue }
            $quit = @($entries | Where-Object { $_.Current.Name -ceq 'Quit' -and $_.Current.IsEnabled })
            if ($entries.Current.Name -cnotcontains 'No agents running' -or $quit.Count -ne 1 -or
                $Process.HasExited -or !(Test-LocalAgentIdle)) {
                [MonitorTray]::Dismiss($handle,$id)
                return $false
            }
            $quit[0].GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke()
            return $true
        }
    }
    return $false
}

function Confirm-UpdateRecovery {
    # Only the timer can authorize a restart. Escape, Cancel, the close button
    # and a missing interactive desktop all leave the updated app untouched.
    if (![Environment]::UserInteractive) { return $false }
    Add-Type -AssemblyName System.Windows.Forms
    $dialog = [Windows.Forms.Form]::new()
    $timer = [Windows.Forms.Timer]::new()
    try {
        $dialog.Text = 'Antigravity Usage Monitor'
        $dialog.StartPosition = 'CenterScreen'
        $dialog.FormBorderStyle = 'FixedDialog'
        $dialog.MinimizeBox = $false
        $dialog.MaximizeBox = $false
        $dialog.ShowInTaskbar = $true
        $dialog.TopMost = $true
        $dialog.AutoSize = $true
        $dialog.AutoSizeMode = 'GrowAndShrink'
        $stack = [Windows.Forms.FlowLayoutPanel]::new()
        $stack.AutoSize = $true
        $stack.FlowDirection = 'TopDown'
        $stack.WrapContents = $false
        $stack.Padding = [Windows.Forms.Padding]::new(16)
        $label = [Windows.Forms.Label]::new()
        $label.AutoSize = $true
        $template = "Antigravity 已更新，将在 {0} 秒后重开以恢复监视栏。`n`n如需保留当前窗口，请取消本次重开。"
        $label.Text = $template -f 8
        $cancel = [Windows.Forms.Button]::new()
        $cancel.AutoSize = $true
        $cancel.Margin = [Windows.Forms.Padding]::new(3,16,3,3)
        $cancel.Text = '取消重开'
        $cancel.DialogResult = 'Cancel'
        $dialog.CancelButton = $cancel
        $stack.Controls.Add($label)
        $stack.Controls.Add($cancel)
        $dialog.Controls.Add($stack)
        $clock = [Diagnostics.Stopwatch]::new()
        $timer.Interval = 200
        $timer.Add_Tick({
            $left = 8 - [Math]::Floor($clock.Elapsed.TotalSeconds)
            if ($left -le 0) {
                $timer.Stop()
                $dialog.DialogResult = 'OK'
            } else {
                $label.Text = $template -f $left
            }
        })
        $dialog.Add_Shown({ $clock.Start(); $timer.Start() })
        return ($dialog.ShowDialog() -eq [Windows.Forms.DialogResult]::OK)
    } finally {
        $timer.Dispose()
        $dialog.Dispose()
    }
}

function Test-RecoveryCandidate($Candidate, $Process, [datetime]$Since, [string]$PreviousVersion) {
    $apps = @(Get-AntigravityMainProcess)
    return ($apps.Count -eq 1 -and $apps[0].ProcessId -eq $Process.Id -and !$Process.HasExited -and
        $apps[0].CreationDate -eq $Candidate.CreationDate -and
        ([datetime]::Now - $Candidate.CreationDate).TotalSeconds -le 60 -and
        (Test-UpdateRestart $apps[0] $Since $PreviousVersion))
}

function Invoke-UpdateRecovery($Candidate, $Process, [datetime]$Since, [string]$PreviousVersion) {
    # Allow the replacement window, agent service and tray to finish starting.
    # Never close a long-running instance or a second app launched by the user.
    $age = ([datetime]::Now - $Candidate.CreationDate).TotalSeconds
    if ($age -lt 0 -or $age -gt 60) { return 'changed' }
    if ($age -lt 8) { Start-Sleep -Seconds (8 - $age) }
    try {
        if (!(Test-RecoveryCandidate $Candidate $Process $Since $PreviousVersion)) { return 'changed' }
        if (!(Test-LocalAgentIdle)) { return 'busy-or-unavailable' }
        if (!(Confirm-UpdateRecovery)) { return 'cancelled' }
        if (!(Test-RecoveryCandidate $Candidate $Process $Since $PreviousVersion)) { return 'changed' }
        # Request-IdleAppExit rechecks the active task status after the countdown.
        if (!(Request-IdleAppExit $Process)) { return 'busy-or-unavailable' }
        if (!$Process.WaitForExit(20000)) { return 'quit-timeout' }
        if (@(Get-AntigravityMainProcess).Count) { return 'another-instance' }
        return 'restart'
    } catch {
        return 'recovery-unavailable'
    }
}
