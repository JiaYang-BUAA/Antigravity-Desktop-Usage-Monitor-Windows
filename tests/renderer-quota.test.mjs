import assert from 'node:assert/strict';
import { createHash, webcrypto } from 'node:crypto';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { normalizeQuota } from '../src/quota.mjs';
import { captureDesktopQuota, createQuotaReader } from '../src/renderer-quota.mjs';

function quotaFixture(t) {
  const desktop = { debugPort: 12341, ports: [12340], serverPid: 44, accountScope: 'S-1-5-21' };
  const target = { type: 'page', id: 'ABC', url: 'https://127.0.0.1:12340/',
    webSocketDebuggerUrl: 'ws://127.0.0.1:12341/devtools/page/ABC' };
  t.mock.method(globalThis, 'fetch', async () => Response.json([target]));
  const state = { now: 0, probes: 0, calls: 0, healthy: true, accountKey: 'a'.repeat(64) };
  const page = {
    origin: new URL(target.url).origin,
    connected: true,
    async evaluate() {
      state.calls++;
      if (state.disconnected) {
        state.disconnected = false;
        throw new Error('connection lost');
      }
      if (state.offline) return { error: 'request-failed', accountKey: state.accountKey };
      return { accountKey: state.accountKey, response: { groups: [{ buckets: [
        { bucketId: 'gemini-5h', remainingFraction: 1 / state.calls },
      ] }] } };
    },
  };
  state.read = createQuotaReader({
    locate: async () => { state.probes++; return desktop; },
    getPage: () => { page.connected = true; return page; },
    healthyProcess: pid => pid === desktop.serverPid && state.healthy,
    now: () => state.now,
  });
  return { state, page };
}

test('warm refresh reads new values and account on the verified page, with a fixed verification deadline', async t => {
  const { state, page } = quotaFixture(t);
  const first = await state.read();
  assert.equal(first.hubPort, 12340);
  state.accountKey = 'b'.repeat(64);
  state.now = 299_999;
  const next = await state.read();
  assert.equal(next.accountKey, state.accountKey);
  assert.equal(next.groups[0].buckets[0].remaining, 0.5);
  assert.equal(state.probes, 1);
  state.now++;
  await state.read();
  assert.equal(state.probes, 2);
  page.connected = false;
  await state.read();
  assert.equal(state.probes, 3);
  state.healthy = false;
  await state.read();
  assert.equal(state.probes, 4);
});

test('reconnects on socket loss without duplicating failed quota requests or reusing stale identity', async t => {
  const { state } = quotaFixture(t);
  await state.read();
  state.disconnected = true;
  await state.read();
  assert.equal(state.probes, 2);
  state.offline = true;
  state.accountKey = 'e'.repeat(64);
  await assert.rejects(state.read(), { code: 'request-failed', accountKey: state.accountKey });
  assert.equal(state.calls, 4);
  assert.equal(state.probes, 2);
  state.offline = false;
  await state.read();
  assert.equal(state.probes, 3);
});

test('distinguishes an empty response from a failed refresh and retains the account fingerprint', async () => {
  const scope = 'S-1-5-21-100-200-300-1001';
  const core = {
    cloudCodeService: { async retrieveUserQuotaSummary() { return {}; } },
    authService: { _lsClient: { async getUserStatus() { return { userStatus: { email: 'sample@example.invalid' } }; } } },
  };
  const el = { '__reactFiber$fixture': { dependencies: { firstContext: { memoizedValue: { core } } } } };
  const capture = () => runInNewContext(`(${captureDesktopQuota})(${JSON.stringify(scope)})`, {
    document: { querySelector: () => el }, TextEncoder, crypto: webcrypto,
  });
  const empty = await capture();
  assert.equal(empty.error, 'empty-quota');
  assert.match(empty.accountKey, /^[a-f\d]{64}$/);
  core.cloudCodeService.retrieveUserQuotaSummary = async () => { throw new Error('offline'); };
  const failed = await capture();
  assert.equal(failed.error, 'request-failed');
  assert.equal(failed.accountKey, empty.accountKey);
});

test('reads the desktop protobuf quota and preserves the existing account fingerprint', async () => {
  const scope = 'S-1-5-21-100-200-300-1001';
  const email = ' Owner@example.invalid ';
  const resetSeconds = 1795248000n;
  const account = {
    email,
    userTier: { name: 'Example Pro', availableCredits: [{ creditType: 1, creditAmount: 9n }] },
  };
  const core = {
    cloudCodeService: {
      async retrieveUserQuotaSummary(forceRefresh) {
        assert.equal(forceRefresh, false);
        return { response: { groups: [{
          displayName: 'Gemini',
          description: 'Models within this group: Gemini 4 Neon, Gemini Helium',
          buckets: [
            { bucketId: 'gemini-weekly', window: 'weekly',
              remaining: { case: 'remainingFraction', value: 0 },
              resetTime: { seconds: resetSeconds, nanos: 500_000_000 } },
            { bucketId: 'gemini-5h', window: '5h',
              remaining: { case: 'remainingAmount', value: 1n } },
          ],
        }] } };
      },
    },
    authService: { _lsClient: { async getUserStatus() { return { userStatus: account }; } } },
  };
  const element = {
    '__reactFiber$fixture': { dependencies: { firstContext: {
      memoizedValue: { other: true },
      next: { memoizedValue: { core } },
    } } },
  };
  const result = await runInNewContext(`(${captureDesktopQuota})(${JSON.stringify(scope)})`, {
    document: { querySelector: () => element }, TextEncoder, crypto: webcrypto,
  });
  const { groups, creditBalance } = normalizeQuota(result);
  assert.deepEqual(Array.from(groups[0].models), ['Gemini 4 Neon', 'Gemini Helium']);
  assert.equal(groups[0].buckets[0].remaining, 0);
  assert.equal(groups[0].buckets[0].resetAt, Number(resetSeconds) * 1000 + 500);
  assert.equal(groups[0].buckets[1].remaining, null);
  assert.equal(creditBalance, 9);
  assert.equal(result.accountKey, createHash('sha256')
    .update(`antigravity-usage-monitor-v1|${scope}|${email.trim().toLowerCase()}`).digest('hex'));
  assert.equal(JSON.stringify(result).includes('example.invalid'), false);
});
