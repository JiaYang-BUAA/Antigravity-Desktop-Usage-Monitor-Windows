import { spawn } from 'node:child_process';
import { rename, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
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

export function resumed(previousMs, nowMs) {
  return nowMs < previousMs || nowMs - previousMs > 30_000;
}

// PageSession has already removed the timed-out command from its pending map.
// Only a still-open socket is worth retrying, and only once per interruption.
export function retryWindowTimeout(session, error) {
  if (!session) return false;
  const timeout = error?.message === 'DevTools command timed out' && session.connected === true;
  const retry = timeout && !session.previousTimeout;
  session.previousTimeout = timeout;
  return retry;
}

// Give the launcher evidence from its own worker rather than a previous run's
// log. No session ids, current model, quota values or account data leave memory.
export function createHeartbeat(directory, appPid, version) {
  const file = join(directory, 'monitor-health.json');
  const temp = file + '.' + process.pid + '.tmp';
  let lastSignature, lastWrite;
  return async (results, quotaReady, at = Date.now()) => {
    const windows = results?.filter(result => result.mounted).length ?? 0;
    const state = !results ? 'waiting-desktop' : !results.length ? 'waiting-window' :
      windows ? (quotaReady ? 'mounted' : 'quota-pending') :
      results.some(result => result.reason === 'mount-failed') ? 'mount-failed' :
      results.some(result => result.reason === 'timeout') ? 'timeout' : 'waiting-composer';
    const signature = state + '/' + windows;
    if (signature === lastSignature && at >= lastWrite && at - lastWrite < 30_000) return;
    lastSignature = signature;
    lastWrite = at;
    try {
      await writeFile(temp, JSON.stringify({pid:process.pid, appPid, version, at, state, windows}));
      await rename(temp, file);
    } catch {
      // A locked or unwritable diagnostic file must not stop the monitor.
      await unlink(temp).catch(() => {});
      lastWrite = at - 25_000;
    }
  };
}

// No launch script stays alive during normal use. Only a desktop exit may
// hand control to the bounded update detector, never a worker error or stop.
export async function recoverAfterExit(lastSeen, {env = process.env, start = spawn} = {}) {
  const shell = env.ANTIGRAVITY_MONITOR_PWSH;
  const app = env.ANTIGRAVITY_MONITOR_APP;
  const version = env.ANTIGRAVITY_MONITOR_VERSION;
  if (!shell || !app || !version || !Number.isSafeInteger(lastSeen)) return;
  // Detached pwsh can exit successfully on Windows before it even opens
  // the script. Use the same independent hidden host as the desktop shortcut.
  const script = fileURLToPath(new URL('../scripts/launch-hidden.vbs',import.meta.url));
  const child = start(join(env.SystemRoot,'System32','wscript.exe'),
    ['//B','//NoLogo',script,shell,app,version,String(lastSeen)],
    {windowsHide:true, detached:true, stdio:'ignore'});
  await new Promise((resolve,reject)=>{
    child.once('error',reject);
    child.once('spawn',resolve);
  });
  child.unref();
}
