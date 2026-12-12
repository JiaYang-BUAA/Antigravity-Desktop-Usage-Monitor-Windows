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
import { createQuotaReader, readDesktopQuota } from './renderer-quota.mjs';
import { SessionStore } from './sessions.mjs';
import { fallbackQuota, loadState, needsStateSave, recordAccountQuota, saveState } from './state.mjs';
import { readMohanActivity, translateMohanPost } from './activity.mjs';
import { checkForUpdate } from './app-update.mjs';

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
  const readCurrentQuota = createQuotaReader({ locate: verifyDesktop, getPage, healthyProcess });
  let quota = data.quotaAccounts[data.accountTag]?.reading ? fallbackQuota(data, null, null) : null;
  let quotaHistory = [];
  let lastAccount = null;
  let accountEpoch = 0;
  let activity = data.activityPost ? {status:'stale', post:data.activityPost} : {status:'syncing'};
  let activityRetryMs = 15_000;
  let nextActivityAt = 0;
  let activityTask;
  let appUpdate = null;
  let nextUpdateAt = Date.now() + 5000;
  let updateTask;
  let hubPorts = [];
  let nextQuotaAt = 0;
  let nextLogScanAt = 0;
  let logTask;
  let quotaTask;
  let quotaStartedAt = 0;
  let retryScheduled = false;
  let refreshSeconds = data.settings?.refreshSeconds === 30 ? 30 : 60;
  let stopped = false;
  let lastCounts = '';
  let lastSave = { ...data };
  let retrySaveAt = 0;
  let viewChanged = false;
  let wakeOnViewChange;
  let lastCycleAt = Date.now();

  function requestViewRefresh() {
    viewChanged = true;
    wakeOnViewChange?.();
  }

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

  async function verifyDesktop() {
    try {
      const desktop = await locateDesktopPorts({ appPid, findDebugPort: true });
      if (desktop.debugPort !== debugPort) {
        throw Object.assign(new Error('Antigravity does not own the expected debug port.'), {
          code: 'debug-port-mismatch',
        });
      }
      if (!hubPorts.length) requestViewRefresh();
      hubPorts = desktop.ports;
      return desktop;
    } catch (error) {
      hubPorts = [];
      throw error;
    }
  }

  async function refreshQuota() {
    retryScheduled = false;
    quotaStartedAt = Date.now();
    try {
      const raw = await readCurrentQuota();
      if (raw.hubPort) hubPorts = [raw.hubPort];
      const accountKey = raw.accountKey;
      quota = { ...publicQuota(raw), accountEpoch: epochFor(accountKey) };
      quotaHistory = recordAccountQuota(data, accountKey, quota);
    } catch (error) {
      const reason = error.code === 'empty-quota' ? 'no-quota' :
        ['app-offline', 'no-local-port', 'desktop-quota-unavailable', 'debug-port-mismatch'].includes(error.code)
          ? 'not-ready' : 'read-failed';
      quota = fallbackQuota(data, error.accountKey, reason);
      quota.accountEpoch = epochFor(error.accountKey ?? null);
      quotaHistory = error.accountKey ? data.quotaAccounts[error.accountKey]?.history ?? [] : [];
      if (error.code) console.log(`Quota unavailable (${error.code})`);
    } finally {
      const now = Date.now();
      nextQuotaAt = !hubPorts.length ? now + 5000 : quota?.stale ? now + 15_000
        : Math.max(now + 5000, Math.min(now, quotaStartedAt) + refreshSeconds * 1000);
    }
  }

  async function save(flush = false) {
    if (!flush && Date.now() < retrySaveAt) return;
    const flushTimestamp = flush && lastSave.quotaAccounts !== data.quotaAccounts;
    if (!flushTimestamp && !needsStateSave(lastSave, data)) return;
    const snapshot = { ...data };
    try {
      await saveState(stateDir, snapshot);
      lastSave = snapshot;
      retrySaveAt = 0;
    } catch (error) {
      if (flush) throw error;
      if (!retrySaveAt) console.error('Could not save monitor state, retrying:', error.code);
      retrySaveAt = Date.now() + 5000;
    }
  }

  async function refreshActivity() {
    try {
      let post = await readMohanActivity();
      activityRetryMs = 15_000;
      nextActivityAt = Date.now() + 5 * 60_000;
      if (activity.post?.postedAt > post.postedAt) {
        activity = { ...activity, status: 'stale' };
      } else {
        if (data.activityPost?.id === post.id && data.activityPost.text === post.text &&
            data.activityPost.postedAt === post.postedAt) {
          post = data.activityPost;
        }
        data.activityPost = post;
        activity = { status: 'ready', post };
        if (!post.textZh) {
          const textZh = await translateMohanPost(post.text).catch(() => null);
          if (textZh) {
            data.activityPost = {...post, textZh};
            activity = {status:'ready', post:data.activityPost};
          }
        }
      }
    } catch {
      activity = { ...activity, status: activity.post ? 'stale' : 'unavailable' };
      nextActivityAt = Date.now() + activityRetryMs;
      activityRetryMs = Math.min(activityRetryMs * 2, 5 * 60_000);
    }
  }

  async function refreshUpdate() {
    const previous = appUpdate;
    if (previous?.status !== 'ready') appUpdate = { status: 'checking' };
    appUpdate = await checkForUpdate(() => execFileAsync(updaterShell, [
      '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File',
      fileURLToPath(new URL('../scripts/update.ps1', import.meta.url)),
      '-InstallRoot', dirname(installDirectory), '-CurrentVersion', version,
    ], { windowsHide: true, timeout: 60_000, maxBuffer: 16_384, signal: updateAbort.signal }), previous);
    nextUpdateAt = appUpdate.nextCheckAt;
  }

  function getPage(target) {
    let session = sessions.get(target.id);
    if (session && (session.closed || session.origin !== new URL(target.url).origin)) {
      session.close();
      sessions.delete(target.id);
      session = null;
    }
    if (!session) {
      session = new PageSession(target);
      sessions.set(target.id, session);
    }
    return session;
  }

  async function cyclePage(target) {
    let session;
    try {
      session = getPage(target);
      if (!session.watching) {
        // Older renderers can keep using the regular refresh if the binding is unavailable.
        session.watching = true;
        await session.watchViewChanges(requestViewRefresh).catch(() => {});
      }
      let view = await session.evaluate(`window.__antigravityUsageMonitor &&
        window.__antigravityUsagePlacement?.revision === ${JSON.stringify(revision)}
          ? window.__antigravityUsagePlacement.inspect() : null`);
      if (!view) {
        session.statsSignature = undefined;
        const settings = JSON.stringify(data.settings);
        view = await session.evaluate(`(() => {
          window.__antigravityUsagePlacement?.dispose?.();
          window.__antigravityUsageMonitor?.dispose?.();
          ${uiScript}
          ${placement}
          window.__antigravityUsagePlacement.revision = ${JSON.stringify(revision)};
          window.__antigravityUsageMonitor.applySettings?.(${settings});
          return window.__antigravityUsagePlacement.inspect();
        })()`);
      }

      if (!view?.ready) {
        session.mounted = false;
        return { mounted: false, matched: false };
      }
      if (!session.mounted && quota?.error === 'not-ready') requestQuotaRetry();
      session.mounted = true;
      const current = JSON.stringify(view.settings);
      if (current !== session.settings) {
        if (session.settings !== undefined || !data.settings) data.settings = view.settings;
        session.settings = current;
      }
      if (view.retry) requestQuotaRetry();
      const statsOpen = view.statsOpen === true;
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
      // An idle window needs only the inspection above. Periodically send a full
      // view anyway for theme changes and time-dependent labels. Never cache patches.
      const payload = JSON.stringify(snapshot);
      const incremental = Boolean(snapshot.quotaPatch || snapshot.stats || view.retry);
      if (!incremental && !view.needsSnapshot && session.lastPayload === payload &&
          performance.now() - session.lastShown < 15_000) {
        return { mounted: true, matched: Boolean(local.session) };
      }
      const expected = JSON.stringify({ conversationId: view.conversationId, model: view.model });
      const mounted = await session.evaluate(`window.__antigravityUsagePlacement.show(${expected}, ${payload})`);
      if (mounted) {
        if (statsOpen) session.statsSignature = statsSignature;
        session.lastPayload = incremental ? null : payload;
        session.lastShown = performance.now();
      }
      return { mounted: Boolean(mounted), matched: Boolean(mounted && local.session) };
    } catch {
      session?.close();
      if (session && session === sessions.get(target.id)) sessions.delete(target.id);
      return { mounted: false, matched: false };
    }
  }

  process.on('SIGINT', () => { stopped = true; });
  process.on('SIGTERM', () => { stopped = true; });
  try {
    while (!stopped && healthyProcess(appPid)) {
      const cycleStarted = Date.now();
      // Wall-clock deadlines also drive the visible countdown. Re-arm them if
      // Windows corrects the clock backwards during a long-running session.
      if (cycleStarted < lastCycleAt) {
        nextQuotaAt = nextActivityAt = nextUpdateAt = nextLogScanAt = retrySaveAt = 0;
        quotaStartedAt = cycleStarted;
      }
      lastCycleAt = cycleStarted;
      viewChanged = false;
      if (!quotaTask && Date.now() >= nextQuotaAt) {
        quotaTask = refreshQuota().finally(() => {
          quotaTask = null;
          requestViewRefresh();
        });
      }
      if (!activityTask && Date.now() >= nextActivityAt) {
        activityTask = refreshActivity().finally(() => { activityTask = null; });
      }
      if (data.settings?.autoUpdate === false) nextUpdateAt = 0;
      else if (canUpdate && !updateTask && Date.now() >= nextUpdateAt) {
        updateTask = refreshUpdate().finally(() => { updateTask = null; });
      }
      // Keep navigation and quota updates responsive while a large log is read.
      // The store publishes its new view atomically at the end of the scan.
      if (!logTask && Date.now() >= nextLogScanAt) {
        logTask = sessionStore.refresh().then(changed => {
          if (changed) requestViewRefresh();
        }).catch(error => {
          console.error('Could not refresh session logs, retrying:', error.code);
        }).finally(() => {
          logTask = null;
          nextLogScanAt = Date.now() + 3500;
        });
      }
      const ports = hubPorts;
      const targets = ports.length ? await listPages(debugPort, ports).catch(() => null) : null;
      if (targets && ports === hubPorts) {
        const results = await Promise.all(targets.map(cyclePage));
        for (const [id, socket] of sessions) {
          if (ports !== hubPorts) break;
          if (targets.some(target => target.id === id)) continue;
          await socket.evaluate('window.__antigravityUsagePlacement?.dispose()').catch(() => {});
          socket.close();
          if (sessions.get(id) === socket) sessions.delete(id);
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
      if (!viewChanged) {
        await new Promise(resolve => {
          const delay = quotaTask ? 1500 : Math.min(1500, Math.max(0, nextQuotaAt - Date.now()));
          const timer = setTimeout(resolve, delay);
          wakeOnViewChange = () => { clearTimeout(timer); resolve(); };
        });
        wakeOnViewChange = undefined;
      }
      // Coalesce rapid navigation. Each pass still reads the actual mounted view.
      const wait = 100 - (Date.now() - cycleStarted);
      if (viewChanged && wait > 0) await sleep(wait);
    }
  } finally {
    updateAbort.abort();
    await quotaTask;
    for (const session of sessions.values()) {
      await session.evaluate('window.__antigravityUsagePlacement?.dispose()').catch(() => {});
      session.close();
    }
    await Promise.all([logTask, activityTask, updateTask]);
    await save(true);
  }
}

try {
  if (args.has('--probe')) await probe();
  else await monitor();
} catch (error) {
  console.error(error.code ?? error.message);
  process.exitCode = 1;
}
