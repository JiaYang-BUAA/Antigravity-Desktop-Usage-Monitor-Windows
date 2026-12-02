import assert from 'node:assert/strict';
import { createHash, webcrypto } from 'node:crypto';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { normalizeQuota } from '../src/quota.mjs';
import { captureDesktopQuota } from '../src/renderer-quota.mjs';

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
  assert.equal(groups[0].buckets[0].remaining, 0);
  assert.equal(groups[0].buckets[0].resetAt, Number(resetSeconds) * 1000 + 500);
  assert.equal(groups[0].buckets[1].remaining, null);
  assert.equal(creditBalance, 9);
  assert.equal(result.accountKey, createHash('sha256')
    .update(`antigravity-usage-monitor-v1|${scope}|${email.trim().toLowerCase()}`).digest('hex'));
  assert.equal(JSON.stringify(result).includes('example.invalid'), false);
});
