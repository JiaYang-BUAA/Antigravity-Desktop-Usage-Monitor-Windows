import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export function refreshCadence(windows, running, recentlyActive = false) {
  // Never rely on a wake-up from a window until its binding has worked.
  if (running || recentlyActive || !windows.length || windows.some(w => !w.mounted || !w.notifies))
    return { poll:1500, scan:3500 };
  if (windows.every(w => w.hidden)) return { poll:10000, scan:25000 };
  return { poll:4000, scan:10000 };
}

export function nextDelay(now, cadence, deadlines) {
  return Math.max(0, Math.min(cadence.poll,
    ...deadlines.filter(Number.isFinite).map(at => at - now)));
}

// No launch script stays alive during normal use. Only a desktop exit may
// hand control to the bounded update detector, never a worker error or stop.
export async function recoverAfterExit(lastSeen, {env = process.env, start = spawn} = {}) {
  const shell = env.ANTIGRAVITY_MONITOR_PWSH;
  const app = env.ANTIGRAVITY_MONITOR_APP;
  const version = env.ANTIGRAVITY_MONITOR_VERSION;
  if (!shell || !app || !version || !Number.isSafeInteger(lastSeen)) return;
  const script = fileURLToPath(new URL('../scripts/launch.ps1',import.meta.url));
  const child = start(shell, ['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',
    script,'-AntigravityExe',app,'-PreviousVersion',version,'-LastSeenMs',String(lastSeen)],
    {windowsHide:true, detached:true, stdio:'ignore'});
  await new Promise((resolve,reject)=>{
    child.once('error',reject);
    child.once('spawn',resolve);
  });
  child.unref();
}
