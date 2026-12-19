#Requires -Version 7.4
$ErrorActionPreference = 'Stop'
# Load just the verifier. This neither launches Antigravity nor touches an installed worker.
$launcher = Join-Path $PSScriptRoot '../scripts/launch.ps1'
$ast = [System.Management.Automation.Language.Parser]::ParseFile($launcher, [ref]$null, [ref]$null)
$verify = $ast.Find({ param($node)
    $node -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -eq 'Wait-MonitorHeartbeat'
}, $true)
if (!$verify) { throw 'Missing heartbeat verification.' }
$temp = [IO.Directory]::CreateTempSubdirectory('antigravity-health-')
try {
    $state = $temp.FullName
    $scripts = [IO.Directory]::CreateDirectory((Join-Path $state '0.2.4/scripts'))
    $fixture = Join-Path $scripts.FullName 'check.ps1'
    Set-Content -LiteralPath $fixture -Value $verify.Extent.Text
    . $fixture
    $file = Join-Path $state 'monitor-health.json'
    $stub = [pscustomobject]@{ Id=502; HasExited=$false }
    $stub | Add-Member ScriptMethod WaitForExit { param($Delay) return $false }
    $start = [datetimeoffset]::UtcNow.ToUnixTimeMilliseconds() - 500
    function Assert-WorkerStatus([hashtable]$Changes, [string]$Expected) {
        $status = @{pid=502; appPid=301; version='0.2.4'; state='mounted'; windows=1; at=$start}
        foreach ($key in $Changes.Keys) { $status[$key] = $Changes[$key] }
        Set-Content -LiteralPath $file -Value ($status | ConvertTo-Json -Compress)
        $result = Wait-MonitorHeartbeat $stub 301 $start
        if ($result -cne $Expected) { throw "Expected $Expected, observed $result." }
    }
    Assert-WorkerStatus @{} 'mounted'
    Assert-WorkerStatus @{state='quota-pending'} 'quota-pending'
    Assert-WorkerStatus @{state='mount-failed';windows=0} 'mount-failed'
    Assert-WorkerStatus @{state='waiting-composer';windows=0} 'waiting-composer'
    Assert-WorkerStatus @{windows=0} 'worker-unconfirmed'
    Assert-WorkerStatus @{pid=501} 'worker-unconfirmed'
    Assert-WorkerStatus @{appPid=300} 'worker-unconfirmed'
    Assert-WorkerStatus @{version='0.2.3'} 'worker-unconfirmed'
    Assert-WorkerStatus @{at=($start-1)} 'worker-unconfirmed'
    Assert-WorkerStatus @{at=($start+60000)} 'worker-unconfirmed'
    $stub.HasExited=$true
    Assert-WorkerStatus @{} 'worker-exited'
    'Launcher heartbeat checks passed.'
} finally {
    if ($temp.Parent.FullName -eq [IO.Path]::TrimEndingDirectorySeparator([IO.Path]::GetTempPath()) -and
        $temp.Name.StartsWith('antigravity-health-')) {
        Remove-Item -LiteralPath $temp.FullName -Recurse -Force
    }
}
