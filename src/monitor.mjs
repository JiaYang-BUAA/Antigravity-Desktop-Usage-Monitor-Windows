import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { listPages, PageSession } from './cdp.mjs';
import { quotaPatch, hourPatch, breakdownPatch, WindowRefresh } from './history-sync.mjs';
import { recordCredits } from './credits.mjs';
import { UsageArchive } from './usage-archive.mjs';
import { refreshCadence, nextDelay, recoverAfterExit, createHeartbeat, resumed, retryWindowTimeout } from './runtime.mjs';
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

function liveSession(session) {
  if (!session) return session;
  const {agents,...main} = session;
  const freeze = value => value?.speedRunning && value.turnStartedAt != null
    ? {...value,turnOutputSpeed:null} : value;
  return agents ? {...freeze(main), agents:{count:agents.count, main:freeze(agents.main),
    combined:freeze(agents.combined), children:freeze(agents.children)}} : freeze(main);
}

async function monitor() {
  if (!Number.isInteger(debugPort) || debugPort < 1 || debugPort > 65535 ||
      !Number.isInteger(appPid) || appPid < 1) {
    throw new Error('Launch the monitor via scripts/launch.ps1');
  }

  const [uiScript, placement, data, packageText, archive] = await Promise.all([
    readFile(new URL('monitor.js', assets), 'utf8'),
    readFile(new URL('placement.js', assets), 'utf8'),
    loadState(stateDir),
    readFile(packageFile, 'utf8'),
    new UsageArchive(stateDir).load(),
  ]);
  const { version } = JSON.parse(packageText);
  const heartbeat = createHeartbeat(stateDir,appPid,version);
  const installDirectory = dirname(fileURLToPath(packageFile));
  const updaterShell = process.env.ANTIGRAVITY_MONITOR_PWSH;
  const canUpdate = Boolean(updaterShell && basename(installDirectory) === version);
  const updateAbort = new AbortController();
  const revision = createHash('sha256').update(uiScript).update(placement).digest('hex');
  const sessions = new Map();
  const results = new Map();
  const windows = new WindowRefresh(async target => {
    const result = await cyclePage(target);
    if (sessions.has(target.id)) {
      const previous = results.get(target.id);
      results.set(target.id,result);
      if (previous?.mounted !== result.mounted || previous?.matched !== result.matched ||
          previous?.reason !== result.reason) requestViewRefresh();
    }
    else results.delete(target.id);
  });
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
  let fastUntil = 0;
  let lastScanStarted = 0;

  function cadence() {
    return refreshCadence([...sessions.values()], sessionStore.hasRunning, Date.now() < fastUntil);
  }

  function pageChanged() {
    const now = Date.now();
    fastUntil = now + 12000;
    nextLogScanAt = Math.min(nextLogScanAt, Math.max(now,lastScanStarted + 1000));
    requestViewRefresh();
  }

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
      quota.credits = recordCredits(data, accountKey, quota);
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
    if (!data.quotaMigrationPending && !flushTimestamp && !needsStateSave(lastSave, data)) {
      retrySaveAt = 0;
      return;
    }
    const snapshot = { ...data };
    try {
      await saveState(stateDir, snapshot);
      delete data.quotaMigrationPending;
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

  // Historical generation metadata is heavier than token counts. Read it
  // only for a selected model, coalesce changes and cancel obsolete work.
  function modelSample(session, model, details) {
    const previous = session.modelSample;
    if (!model || typeof model !== 'string' || !details?.rows.some(row => row.model === model)) {
      previous?.controller.abort();
      session.modelSample = null;
      return null;
    }
    const {start,end} = details;
    const now = performance.now();
    if (previous && previous.model === model && previous.start === start && previous.end === end &&
        (previous.key === details.key || previous.pending || now - previous.at < 30_000)) {
      return previous.result;
    }
    previous?.controller.abort();
    const controller = new AbortController();
    const sample = {model,start,end,key:details.key,controller,pending:true,at:now,result:{model,start,end,pending:true}};
    session.modelSample = sample;
    sessionStore.modelSpeed(model,start,end,controller.signal)
      .catch(() => ({speed:null,count:0}))
      .then(result => {
        if (controller.signal.aborted || session.modelSample !== sample) return;
        sample.result = {model,start,end,...result};
        sample.pending = false;
        requestViewRefresh();
      });
    return sample.result;
  }

  function getPage(target) {
    let session = sessions.get(target.id);
    if (session && (session.closed || session.origin !== new URL(target.url).origin)) {
      session.modelSample?.controller.abort();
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
        session.notifies = await session.watchViewChanges(pageChanged).then(() => true,() => false);
      }
      let view = await session.evaluate(`window.__antigravityUsageMonitor &&
        window.__antigravityUsagePlacement?.revision === ${JSON.stringify(revision)}
          ? window.__antigravityUsagePlacement.inspect() : null`);
      if (sessions.get(target.id) !== session) return {mounted:false,matched:false};
      if (!view) {
        session.statsSignature = undefined;
        session.hourView = session.breakdown = null;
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

      if (sessions.get(target.id) !== session) return {mounted:false,matched:false};
      session.conversationId = view?.conversationId ?? null;
      if (!view?.ready) {
        modelSample(session,null);
        retryWindowTimeout(session,null);
        session.mounted = false;
        return { mounted: false, matched: false, reason:view?.reason ?? 'waiting-composer' };
      }
      if (!session.mounted && quota?.error === 'not-ready') requestQuotaRetry();
      session.mounted = true;
      session.hidden = view.hidden === true;
      const current = JSON.stringify(view.settings);
      if (current !== session.settings) {
        if (session.settings !== undefined || !data.settings) data.settings = view.settings;
        session.settings = current;
      }
      if (view.retry) requestQuotaRetry();
      const statsOpen = view.statsOpen === true;
      const now = Date.now();
      const local = sessionStore.snapshot(view.conversationId, now, false);
      const usage = archive.view(sessionStore,now);
      // Preserve tokens without a timestamp in the all-time count only.
      const all = local.totals.all == null ? usage.totals.all :
        (usage.totals.all ?? 0) + Math.max(0, local.totals.all - usage.timed);
      const model = view.model ?? local.session?.model ?? null;
      const selected = selectQuotaGroup(quota?.groups ?? [], model);
      const activePool = typeof selected === 'string' ? selected : selected?.id ?? null;
      const snapshot = {
        version,
        appUpdate,
        quota: { ...(quota ?? { groups: [], readAt: null, stale: false }), nextAt: nextQuotaAt, refreshing: retryScheduled || Boolean(quotaTask) },
        retryAcknowledged: Boolean(view.retry),
        activity,
        // The renderer advances the live average on its own clock. Sending a
        // different float every poll would invalidate the whole overview.
        session: liveSession(local.session),
        totals: {...usage.totals, all, archiveError:archive.error || Boolean(data.quotaArchiveError || retrySaveAt)},
        model,
        activePool,
      };
      let statsSignature, details;
      if (statsOpen) {
        statsSignature = usage.key;
        const updates = hourPatch(session.hourView,view.needsStats ? null : view.statsKey,usage);
        if (updates) snapshot.hourPatch = updates;
        const {start,end} = view.statsRange ?? {};
        if (Number.isSafeInteger(start) && Number.isSafeInteger(end) && start >= 0 && end > start &&
            end <= now + 26*3600000) {
          const key = [sessionStore.breakdownRevision,statsSignature,start,end].join('/');
          details = session.breakdown?.key === key ? session.breakdown :
            {key,start,end,...sessionStore.breakdown(start,end)};
          const changes = breakdownPatch(session.breakdown,view.breakdownKey,details);
          if (changes) snapshot.breakdownPatch = changes;
        }
        snapshot.modelSample = modelSample(session,view.statsModel,details);
        const sameAccount = session.statsSignature !== undefined && (quota?.accountEpoch ?? null) === view.historyEpoch;
        const patch = quotaPatch(quotaHistory, view.historySince, sameAccount);
        if (patch) snapshot.quotaPatch = patch;
      } else {
        if (session.modelSample) modelSample(session,null);
        session.breakdown = null;
        session.hourView = null;
      }
      // An idle window needs only the inspection above. Periodically send a full
      // view anyway for theme changes and time-dependent labels. Never cache patches.
      const payload = JSON.stringify(snapshot);
      const incremental = Boolean(snapshot.quotaPatch || snapshot.hourPatch || snapshot.breakdownPatch || view.retry);
      if (!incremental && !view.needsSnapshot && session.lastPayload === payload &&
          performance.now() - session.lastShown < 15_000) {
        retryWindowTimeout(session,null);
        return { mounted: true, matched: Boolean(local.session) };
      }
      const expected = JSON.stringify({ conversationId: view.conversationId, model: view.model });
      const mounted = await session.evaluate(`window.__antigravityUsagePlacement.show(${expected}, ${payload})`);
      retryWindowTimeout(session,null);
      session.mounted = Boolean(mounted);
      if (mounted) {
        if (statsOpen) {
          session.statsSignature = statsSignature;
          session.hourView = {key:usage.key,history:usage.history};
          session.breakdown = details;
        }
        session.lastPayload = incremental ? null : payload;
        session.lastShown = performance.now();
      }
      return { mounted: Boolean(mounted), matched: Boolean(mounted && local.session),
        ...(!mounted && {reason:'mount-failed'}) };
    } catch (error) {
      if (session && retryWindowTimeout(session,error)) {
        session.mounted = false;
        requestViewRefresh();
        return {mounted:false,matched:false,reason:'timeout'};
      }
      session?.modelSample?.controller.abort();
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
      if (resumed(lastCycleAt,cycleStarted)) {
        nextQuotaAt = nextActivityAt = nextUpdateAt = nextLogScanAt = retrySaveAt = 0;
        quotaStartedAt = lastScanStarted = 0;
        fastUntil = cycleStarted + 12000;
        results.clear();
        for (const session of sessions.values()) {
          session.lastPayload = null;
          session.mounted = false;
          retryWindowTimeout(session,null);
        }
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
        activityTask = refreshActivity().finally(() => { activityTask = null; requestViewRefresh(); });
      }
      if (data.settings?.autoUpdate === false) nextUpdateAt = 0;
      else if (canUpdate && !updateTask && Date.now() >= nextUpdateAt) {
        updateTask = refreshUpdate().finally(() => { updateTask = null; requestViewRefresh(); });
      }
      // Keep navigation and quota updates responsive while a large log is read.
      // The store publishes its new view atomically at the end of the scan.
      if (!logTask && Date.now() >= nextLogScanAt) {
        lastScanStarted = Date.now();
        const activeIds = [...sessions.values()].map(s => s.conversationId).filter(Boolean);
        logTask = sessionStore.refresh({activeIds}).then(async changed => {
          if (changed) requestViewRefresh();
          archive.view(sessionStore);
          const previousError = archive.error;
          await archive.flush();
          if (archive.error !== previousError) requestViewRefresh();
        }).catch(error => {
          console.error('Could not refresh session logs, retrying:', error.code);
        }).finally(() => {
          logTask = null;
          nextLogScanAt = Date.now() + cadence().scan;
          // A scan can complete after the main loop has gone to sleep.
          if (sessionStore.hasRunning) requestViewRefresh();
        });
      }
      const ports = hubPorts;
      const targets = ports.length ? await listPages(debugPort, ports).catch(() => null) : null;
      if (targets && ports === hubPorts) {
        const ids = new Set(targets.map(target => target.id));
        windows.retain(ids);
        for (const target of targets) windows.schedule(target);
        for (const [id, socket] of sessions) {
          if (ports !== hubPorts) break;
          if (ids.has(id)) continue;
          socket.modelSample?.controller.abort();
          sessions.delete(id);
          results.delete(id);
          socket.evaluate('window.__antigravityUsagePlacement?.dispose()').catch(() => {}).finally(() => socket.close());
        }
        const mounted = [...results.values()].filter(result => result.mounted).length;
        const matched = [...results.values()].filter(result => result.matched).length;
        const counts = `windows=${mounted} sessions=${matched} quotaGroups=${quota?.groups.length ?? 0}`;
        if (counts !== lastCounts) console.log(counts);
        lastCounts = counts;
      }
      await heartbeat(targets && ports === hubPorts ? [...results.values()] : null,
        Boolean(quota?.groups?.length && !quota.stale));
      const nextRefreshSeconds = data.settings?.refreshSeconds === 30 ? 30 : 60;
      if (nextRefreshSeconds !== refreshSeconds) nextQuotaAt = Date.now();
      refreshSeconds = nextRefreshSeconds;
      await save();
      if (!viewChanged) {
        await new Promise(resolve => {
          const delay = nextDelay(Date.now(), cadence(), [
            quotaTask ? null : nextQuotaAt, logTask ? null : nextLogScanAt,
            activityTask ? null : nextActivityAt,
            canUpdate && data.settings?.autoUpdate !== false && !updateTask ? nextUpdateAt : null,
            retrySaveAt || null,
          ]);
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
    await Promise.all([windows.stop(),quotaTask]);
    await Promise.all([...sessions.values()].map(async session => {
      session.modelSample?.controller.abort();
      await session.evaluate('window.__antigravityUsagePlacement?.dispose()').catch(() => {});
      session.close();
    }));
    await Promise.all([logTask, activityTask, updateTask]);
    await archive.flush(Date.now(),true);
    await save(true);
  }
  if (!stopped && args.has('--detached')) await recoverAfterExit(lastCycleAt);
}

try {
  if (args.has('--probe')) await probe();
  else await monitor();
} catch (error) {
  console.error(error.code ?? error.message);
  process.exitCode = 1;
}
