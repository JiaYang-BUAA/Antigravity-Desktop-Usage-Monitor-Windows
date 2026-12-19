import assert from 'node:assert/strict';
import { test } from 'node:test';
import { normalizeQuota, selectQuotaGroup } from '../src/quota.mjs';

const resetTime = '2026-11-26T14:25:00Z';
const bucket = (bucketId, window, remainingFraction, extra = {}) => ({
  bucketId,
  displayName: `${window} window`,
  window,
  remainingFraction,
  resetTime,
  ...extra,
});

function snapshot() {
  return {
    response: { groups: [
      { displayName: 'Gemini Models', buckets: [bucket('gemini-weekly', 'weekly', 0.9), bucket('gemini-5h', '5h', 0)] },
      { displayName: 'Claude and GPT models', buckets: [bucket('3p-weekly', 'weekly', 0.4), bucket('3p-5h', '5h', 1)] },
      { displayName: 'Gemini 4 Argon', buckets: [bucket('gemini-argon-wtu-weekly', 'weekly', 1)] },
    ] },
  };
}

test('normalizes all desktop pools and preserves exhaustion and UTC reset times', () => {
  const { groups, readAt } = normalizeQuota(snapshot(), 100);
  assert.equal(readAt, 100);
  assert.deepEqual(groups.map(group => group.id), ['gemini', '3p', 'gemini-argon-wtu']);
  assert.deepEqual(groups.map(group => group.buckets.map(bucket => bucket.windowHours)), [[168, 5], [168, 5], [168]]);
  assert.deepEqual(groups[0].buckets[1], {
    id: 'gemini-5h',
    name: '5h window',
    windowHours: 5,
    remaining: 0,
    resetAt: Date.parse(resetTime),
  });
});

test('leaves unsupported field values unknown while rendering new window types', () => {
  const payload = snapshot();
  payload.response.groups.push({ groupId: 'future', displayName: 'Future Models', buckets: [
    bucket('future-30d', '30d', 0.55),
    bucket('future-experimental', 'experimental', -1, { resetTime: 'Wed afternoon' }),
    bucket('future-omitted', 'daily', undefined),
    bucket('future-disabled', 'weekly', 0, { disabled: true }),
    bucket('gemini-weekly', 'weekly', 0),
  ] });
  const group = normalizeQuota(payload).groups[3];
  assert.equal(group.id, 'future');
  assert.deepEqual(group.buckets.map(bucket => [bucket.windowHours, bucket.remaining]), [
    [720, 0.55], [null, null], [24, null], [168, null],
  ]);
  assert.equal(group.buckets[1].resetAt, null);
  assert.equal(group.buckets[3].disabled, true);
  assert.equal(group.buckets[3].resetAt, null);
});

test('accepts an explicit Google AI credit balance, including zero, and preserves unknown', () => {
  const payload = snapshot();
  assert.equal(normalizeQuota(payload).creditBalance, null);
  assert.equal(normalizeQuota({ ...payload, creditBalance: '0' }).creditBalance, 0);
  assert.equal(normalizeQuota({ ...payload, creditBalance: '1732' }).creditBalance, 1732);
  assert.equal(normalizeQuota({ ...payload, creditBalance: '9007199254740992' }).creditBalance, null);
});

test('does not report an absent or invalid quota payload as successful', () => {
  assert.throws(() => normalizeQuota({}), { code: 'empty-quota' });
  assert.throws(() => normalizeQuota({ response: { groups: [
    { buckets: [bucket('missing', '5h', undefined), bucket('out-of-range', '5h', 1.1)] },
  ] } }), { code: 'empty-quota' });
});

test('selects known pools and keeps unknown or mixed routing unresolved', () => {
  const { groups } = normalizeQuota(snapshot());
  const choose = model => selectQuotaGroup(groups, model)?.id;
  assert.equal(choose('Gemini 4 Argon Medium'), 'gemini-argon-wtu');
  assert.equal(choose('Gemini 4 Neon High'), 'gemini');
  assert.equal(choose('Gemini Helium Extra High'), 'gemini');
  assert.equal(choose('gemini-helium-medium'), 'gemini');
  assert.equal(choose('Gemini HeliumX'), undefined);
  assert.equal(choose('gemini-3.8-flash-high'), 'gemini');
  assert.equal(choose('claude-opus-5-5-medium'), '3p');
  assert.equal(choose('GPT-OSS 120B'), '3p');
  assert.equal(choose('Orchestrator'), undefined);
  assert.equal(choose('Gemini 5 Experiment'), undefined);
  assert.equal(selectQuotaGroup(groups.slice(0, 1), 'Gemini 4 Argon Medium'), null);
});

test('uses the desktop model list for new names, explicit variants and changes of pool', () => {
  const payload = snapshot();
  payload.response.groups[0].description = 'Models within this group: Gemini 4 Neon, Gemini Helium, Orchestrator (Neon), Gemini Future';
  const { groups } = normalizeQuota(payload);
  const choose = model => selectQuotaGroup(groups, model)?.id;
  assert.equal(choose('Gemini Helium Extra High'), 'gemini');
  assert.equal(choose('Gemini 4 Neon Extra High'), 'gemini');
  assert.equal(choose('Orchestrator (Neon)'), 'gemini');
  assert.equal(choose('Orchestrator'), undefined);
  assert.equal(choose('Gemini Future 高'), 'gemini');
  assert.equal(choose('Gemini Future Plus'), undefined);
  groups[2].models = ['Gemini Helium'];
  assert.equal(choose('Gemini Helium Extra High'), undefined);
  groups[0].models = ['Gemini 4 Neon'];
  assert.equal(choose('Gemini Helium Extra High'), 'gemini-argon-wtu');
});
