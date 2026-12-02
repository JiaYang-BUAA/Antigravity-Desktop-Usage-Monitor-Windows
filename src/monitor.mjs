import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { listPages, PageSession } from './cdp.mjs';
import { quotaPatch } from './history-sync.mjs';
import { locateDesktopPorts, selectQuotaGroup } from './quota.mjs';
import { readDesktopQuota } from './renderer-quota.mjs';
import { SessionStore } from './sessions.mjs';
import { fallbackQuota, loadState, recordAccountQuota, saveState } from './state.mjs';
import { readMohanActivity, translateMohanPost } from './activity.mjs';

const stateDir = join(process.env.LOCALAPPDATA, 'AntigravityUsageMonitor');
const assets = new URL('../assets/', import.meta.url);
const packageFile = new URL('../package.json', import.meta.url);
const execFileAsync = promisify(execFile);
const args = new Map(process.argv.slice(2).map(arg => arg.split('=')));
const debugPort = Number(args.get('--port'));
const appPid = Number(args.get('--app-pid')) || undefined;
const sessionStore = new SessionStore();

function healthyProcess(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function publicQuota(raw) {
  const { groups, readAt, creditBalance, planName: plan } = raw;
  return { groups, readAt, creditBalance, plan, stale: false };
}

async function probe() {
  const desktop = await locateDesktopPorts({ appPid, findDebugPort: true });
  const [quota] = await Promise.all([readDesktopQuota(desktop), sessionStore.refresh()]);
  const { totals, history } = sessionStore.snapshot(null);
  console.log(JSON.stringify({
    quota: publicQuota(quota),
    totals,
    historyBuckets: history.length,
  }, null, 2));
}

async function monitor() {
  if (!Number.isInteger(debugPort) || debugPort < 1 || debugPort > 65535 ||
      !Number.isInteger(appPid) || appPid < 1) {
    throw new Error('Launch the monitor via scripts/launch.ps1');
  }

  const [uiScript, placement, data, packageText] = await Promise.all([
    readFile(new URL('monitor.js', assets), 'utf8'),
    readFile(new URL('placement.js', assets), 'utf8'),
    loadState(stateDir),
    readFile(packageFile, 'utf8'),
  ]);
  const { version } = JSON.parse(packageText);
  const installDirectory = dirname(fileURLToPath(packageFile));
  const updaterShell = process.env.ANTIGRAVITY_MONITOR_PWSH;
  const canUpdate = Boolean(updaterShell && basename(installDirectory) === version);
  const updateAbort = new AbortController();
  const revision = createHash('sha256').update(uiScript).update(placement).digest('hex');
  const sessions = new Map();
  let quota = data.quotaAccounts[data.accountTag]?.reading ? fallbackQuota(data, null, null) : null;
  let quotaHistory = [];
  let lastAccount = null;
  let accountEpoch = 0;
  let activity = { status: 'syncing' };
  let nextActivityAt = 0;
  let activityTask;
  let appUpdate = null;
  let nextUpdateAt = Date.now() + 5000;
  let updateTask;
  let hubPorts = [];
  let nextQuotaAt = 0;
  let nextLogScanAt = 0;
  let quotaTask;
  let quotaStartedAt = 0;
  let retryScheduled = false;
  let refreshSeconds = data.settings?.refreshSeconds === 30 ? 30 : 60;
  let stopped = false;
  let lastCounts = '';
  let lastSave = { ...data };

  function requestQuotaRetry() {
    if (quotaTask) return;
    retryScheduled = true;
    nextQuotaAt = Math.min(nextQuotaAt, Math.max(Date.now(), quotaStartedAt + 5000));
  }

  function epochFor(accountKey) {
    if (lastAccount !== accountKey) accountEpoch++;
    lastAccount = accountKey;
    return accountKey ? accountEpoch : null;
  }

  async function refreshQuota() {
    retryScheduled = false;
    quotaStartedAt = Date.now();
    let portsVerified = false;
    try {
      const desktop = await locateDesktopPorts({ appPid, findDebugPort: true });
      if (desktop.debugPort !== debugPort) {
        hubPorts = [];
        throw Object.assign(new Error('Antigravity does not own the expected debug port.'), {
          code: 'debug-port-mismatch',
        });
      }
      hubPorts = desktop.ports;
      portsVerified = true;
      const raw = await readDesktopQuota(desktop, debugPort);
      if (raw.hubPort) hubPorts = [raw.hubPort];
      const accountKey = raw.accountKey;
      quota = { ...publicQuota(raw), accountEpoch: epochFor(accountKey) };
      quotaHistory = recordAccountQuota(data, accountKey, quota);
    } catch (error) {
      if (!portsVerified) hubPorts = [];
      const reason = error.code === 'empty-quota' ? 'no-quota' :
        ['app-offline', 'no-local-port', 'desktop-quota-unavailable', 'debug-port-mismatch'].includes(error.code)
          ? 'not-ready' : 'read-failed';
      quota = fallbackQuota(data, error.accountKey, reason);
      quota.accountEpoch = epochFor(error.accountKey ?? null);
      quotaHistory = error.accountKey ? data.quotaAccounts[error.accountKey]?.history ?? [] : [];
      if (error.code) console.log(`Quota unavailable (${error.code})`);
    } finally {
      const retrySeconds = hubPorts.length ? refreshSeconds : 5;
      nextQuotaAt = Date.now() + retrySeconds * 1000;
    }
  }

  async function save() {
    if (lastSave.settings === data.settings && lastSave.quotaAccounts === data.quotaAccounts &&
        lastSave.accountTag === data.accountTag) return;
    const snapshot = { ...data };
    await saveState(stateDir, snapshot);
    lastSave = snapshot;
  }

  async function refreshActivity() {
    try {
      const post = await readMohanActivity();
      if (activity.post?.postedAt > post.postedAt) {
        activity = { ...activity, status: 'stale' };
      } else {
        if (activity.post?.id === post.id && activity.post.text === post.text) {
          post.textZh = activity.post.textZh;
        }
        activity = { status: 'ready', post };
        post.textZh ??= await translateMohanPost(post.text).catch(() => null);
      }
    } catch {
      activity = { ...activity, status: activity.post ? 'stale' : 'unavailable' };
    } finally {
      nextActivityAt = Date.now() + 5 * 60 * 1000;
    }
  }

  async function refreshUpdate() {
    try {
      const { stdout } = await execFileAsync(updaterShell, [
        '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File',
        fileURLToPath(new URL('../scripts/update.ps1', import.meta.url)),
        '-InstallRoot', dirname(installDirectory), '-CurrentVersion', version,
      ], { windowsHide: true, timeout: 60_000, maxBuffer: 16_384, signal: updateAbort.signal });
      appUpdate = JSON.parse(stdout);
    } catch {
      if (appUpdate?.status !== 'ready') appUpdate = { status: 'unavailable' };
    } finally {
      nextUpdateAt = Date.now() + 60 * 60 * 1000;
    }
  }

  async function cyclePage(target) {
    let session = sessions.get(target.id);
    if (session && session.origin !== new URL(target.url).origin) {
      session.close();
      sessions.delete(target.id);
      session = null;
    }
    if (!session) {
      session = new PageSession(target);
      sessions.set(target.id, session);
    }
    try {
      const installed = await session.evaluate('window.__antigravityUsageMonitor ? window.__antigravityUsagePlacement?.revision : null');
      if (installed !== revision) {
        session.statsSignature = undefined;
        const settings = JSON.stringify(data.settings);
        await session.evaluate(`(() => {
          window.__antigravityUsagePlacement?.dispose?.();
          window.__antigravityUsageMonitor?.dispose?.();
          ${uiScript}
          ${placement}
          window.__antigravityUsagePlacement.revision = ${JSON.stringify(revision)};
          window.__antigravityUsageMonitor.applySettings?.(${settings});
          return true;
        })()`);
      }

      const view = await session.evaluate('window.__antigravityUsagePlacement.inspect()');
      if (!view) return { mounted: false, matched: false };
      if (view.retry) requestQuotaRetry();
      const statsOpen = view.ready && view.statsOpen === true;
      const local = sessionStore.snapshot(view.conversationId, Date.now(), statsOpen);
      const model = view.model ?? local.session?.model ?? null;
      const selected = selectQuotaGroup(quota?.groups ?? [], model);
      const activePool = typeof selected === 'string' ? selected : selected?.id ?? null;
      const snapshot = {
        version,
        appUpdate,
        quota: { ...(quota ?? { groups: [], readAt: null, stale: false }), nextAt: nextQuotaAt, refreshing: retryScheduled || Boolean(quotaTask) },
        retryAcknowledged: Boolean(view.retry),
        activity,
        session: local.session,
        totals: local.totals,
        model,
        activePool,
      };
      let statsSignature;
      if (statsOpen) {
        statsSignature = JSON.stringify([local.stats, local.history]);
        if (view.needsStats || session.statsSignature !== statsSignature) {
          snapshot.stats = local.stats;
          snapshot.history = local.history;
        }
        const sameAccount = session.statsSignature !== undefined && (quota?.accountEpoch ?? null) === view.historyEpoch;
        const patch = quotaPatch(quotaHistory, view.historySince, sameAccount);
        if (patch) snapshot.quotaPatch = patch;
      }
      const mounted = await session.evaluate(`window.__antigravityUsagePlacement.show(${JSON.stringify(view)}, ${JSON.stringify(snapshot)})`);
      if (mounted) {
        if (statsOpen) session.statsSignature = statsSignature;
        const settings = await session.evaluate('window.__antigravityUsageMonitor.getSettings()');
        const current = JSON.stringify(settings);
        if (settings && current !== session.settings) {
          if (session.settings !== undefined || !data.settings) data.settings = settings;
          session.settings = current;
        }
      }
      return { mounted: Boolean(mounted), matched: Boolean(mounted && local.session) };
    } catch {
      session.close();
      sessions.delete(target.id);
      return { mounted: false, matched: false };
    }
  }

  process.on('SIGINT', () => { stopped = true; });
  process.on('SIGTERM', () => { stopped = true; });
  try {
    while (!stopped && healthyProcess(appPid)) {
      if (!quotaTask && Date.now() >= nextQuotaAt) {
        quotaTask = refreshQuota().finally(() => { quotaTask = null; });
      }
      if (!activityTask && Date.now() >= nextActivityAt) {
        activityTask = refreshActivity().finally(() => { activityTask = null; });
      }
      if (data.settings?.autoUpdate === false) nextUpdateAt = 0;
      else if (canUpdate && !updateTask && Date.now() >= nextUpdateAt) {
        updateTask = refreshUpdate().finally(() => { updateTask = null; });
      }
      const [, targets] = await Promise.all([
        (async () => {
          if (Date.now() < nextLogScanAt) return;
          await sessionStore.refresh();
          nextLogScanAt = Date.now() + 3500;
        })(),
        hubPorts.length ? listPages(debugPort, hubPorts).catch(() => null) : null,
      ]);
      if (targets) {
        const results = await Promise.all(targets.map(cyclePage));
        for (const [id, socket] of sessions) {
          if (targets.some(target => target.id === id)) continue;
          await socket.evaluate('window.__antigravityUsagePlacement?.dispose()').catch(() => {});
          socket.close();
          sessions.delete(id);
        }
        const mounted = results.filter(result => result.mounted).length;
        const matched = results.filter(result => result.matched).length;
        const counts = `windows=${mounted} sessions=${matched} quotaGroups=${quota?.groups.length ?? 0}`;
        if (counts !== lastCounts) console.log(counts);
        lastCounts = counts;
      }
      const nextRefreshSeconds = data.settings?.refreshSeconds === 30 ? 30 : 60;
      if (nextRefreshSeconds !== refreshSeconds) nextQuotaAt = Date.now();
      refreshSeconds = nextRefreshSeconds;
      await save();
      await sleep(1500);
    }
  } finally {
    updateAbort.abort();
    for (const session of sessions.values()) {
      await session.evaluate('window.__antigravityUsagePlacement?.dispose()').catch(() => {});
      session.close();
    }
    await Promise.all([quotaTask, activityTask, updateTask]);
    await save();
  }
}

try {
  if (args.has('--probe')) await probe();
  else await monitor();
} catch (error) {
  console.error(error.code ?? error.message);
  process.exitCode = 1;
}
