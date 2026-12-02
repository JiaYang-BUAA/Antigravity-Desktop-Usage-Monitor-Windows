import { listPages, PageSession } from './cdp.mjs';
import { normalizeQuota, readQuota } from './quota.mjs';

// Runs in the verified Antigravity Hub page. Keep credentials in the app's
// service and return only the quota fields and a local account fingerprint.
export async function captureDesktopQuota(accountScope) {
  const anchor = document.querySelector('[data-testid="model-selector-trigger"]') ??
    document.querySelector('[data-testid="agent-input-box"]');
  if (!anchor) return null;
  const fiberKey = Object.getOwnPropertyNames(anchor).find(key => key.startsWith('__reactFiber$'));

  let services;
  for (let fiber = anchor[fiberKey], level = 0; fiber && level < 300 && !services; fiber = fiber.return, level++) {
    let context = fiber.dependencies?.firstContext;
    for (let depth = 0; context && depth < 40; context = context.next, depth++) {
      const core = context.memoizedValue?.core;
      if (typeof core?.cloudCodeService?.retrieveUserQuotaSummary === 'function') {
        services = core;
        break;
      }
    }
  }
  if (!services) return null;

  function resetIso(timestamp) {
    if (typeof timestamp === 'string') return timestamp;
    if (typeof timestamp?.seconds !== 'bigint') return null;
    const millis = Number(timestamp.seconds) * 1000 + Math.trunc((timestamp.nanos ?? 0) / 1e6);
    const date = new Date(millis);
    return Number.isFinite(date.getTime()) ? date.toISOString() : null;
  }

  async function accountInfo() {
    try {
      const client = services.authService?._lsClient;
      const status = (await client?.getUserStatus?.())?.userStatus;
      const email = typeof status?.email === 'string' ? status.email.trim().toLowerCase() : '';
      let accountKey = null;
      if (accountScope && email) {
        const input = new TextEncoder().encode(`antigravity-usage-monitor-v1|${accountScope}|${email}`);
        const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', input));
        accountKey = Array.from(hash, byte => byte.toString(16).padStart(2, '0')).join('');
      }
      const plan = status?.userTier?.name || status?.planStatus?.planInfo?.planName;
      const amount = status?.userTier?.availableCredits?.find(credit =>
        credit.creditType === 'GOOGLE_ONE_AI' || credit.creditType === 1)?.creditAmount;
      return {
        accountKey,
        planName: typeof plan === 'string' ? plan.slice(0, 160) : null,
        creditBalance: typeof amount === 'bigint' ? String(amount) : amount,
      };
    } catch {
      return {};
    }
  }

  let raw;
  try {
    raw = await services.cloudCodeService.retrieveUserQuotaSummary(false);
  } catch {
    return { error: 'request-failed', ...await accountInfo() };
  }
  if (!Array.isArray(raw?.response?.groups)) return { error: 'empty-quota', ...await accountInfo() };
  const response = {
    groups: raw.response.groups.map(group => ({
      groupId: group.groupId,
      displayName: group.displayName,
      buckets: (group.buckets ?? []).map(bucket => ({
        bucketId: bucket.bucketId,
        displayName: bucket.displayName,
        window: bucket.window,
        remainingFraction: bucket.remaining?.case === 'remainingFraction'
          ? bucket.remaining.value
          : bucket.remainingFraction,
        resetTime: resetIso(bucket.resetTime),
        disabled: bucket.disabled === true,
      })),
    })),
  };
  return { response, ...await accountInfo() };
}

export async function readDesktopQuota(desktop, debugPort = desktop.debugPort) {
  if (desktop.legacyQuota) return readQuota({ appPid: desktop.appPid });
  if (debugPort) {
    let failure;
    for (const target of await listPages(debugPort, desktop.ports)) {
      const page = new PageSession(target);
      try {
        const expression = `(${captureDesktopQuota})(${JSON.stringify(desktop.accountScope)})`;
        const payload = await page.evaluate(expression, { awaitPromise: true, timeoutMs: 9000 });
        if (!payload) continue;
        const accountKey = typeof payload.accountKey === 'string' && /^[a-f\d]{64}$/.test(payload.accountKey)
          ? payload.accountKey : null;
        try {
          if (payload.error === 'request-failed') throw Object.assign(new Error('Quota request failed.'), { code: payload.error });
          return {
            ...normalizeQuota(payload),
            hubPort: Number(new URL(target.url).port),
            accountKey,
            planName: typeof payload.planName === 'string' ? payload.planName : null,
          };
        } catch (error) {
          failure = Object.assign(error, { accountKey });
        }
      } catch {
        // Another Antigravity window may be ready even when this one is loading.
      } finally {
        page.close();
      }
    }
    if (failure) throw failure;
  }
  throw Object.assign(new Error('The Antigravity desktop quota view is unavailable.'), {
    code: 'desktop-quota-unavailable',
  });
}
