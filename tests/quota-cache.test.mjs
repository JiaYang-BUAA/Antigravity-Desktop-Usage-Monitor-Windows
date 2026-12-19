import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { quotaPatch } from '../src/history-sync.mjs';
import { fallbackQuota, loadState, needsStateSave, recordAccountQuota, saveState } from '../src/state.mjs';

const first = 'a'.repeat(64);
const second = 'b'.repeat(64);
const day = 86_400_000;

function reading(readAt, remaining) {
  return {
    readAt, plan: 'not persisted', creditBalance: 10,
    groups: [{ id: 'gemini', name: 'Gemini', buckets: [
      { id: 'gemini-week', name: 'Weekly', remaining, resetAt: readAt + 3600000, windowHours: 168 },
    ] }],
  };
}

test('the latest reading retains model membership without copying it into historical samples', () => {
  const data = { quotaAccounts: {} };
  const now = Date.now();
  const quota = reading(now, 0.4);
  quota.groups[0].models = ['Gemini Helium', 'Gemini 4 Neon'];
  const history = recordAccountQuota(data, first, quota, now);
  assert.deepEqual(fallbackQuota(data, first, 'missing', now).groups[0].models, quota.groups[0].models);
  assert.equal(JSON.stringify(history).includes('Helium'), false);
});

test('unchanged polls refresh memory but only new samples and changes require a write', () => {
  const data = { quotaAccounts: {} };
  const start = Date.now();
  const quota = reading(start, 0.4);
  const bucket = quota.groups[0].buckets[0];
  bucket.id = 'gemini:weekly';
  recordAccountQuota(data, first, quota, start);
  const saved = { ...data };
  assert.equal(data.quotaAccounts[first].history[0].buckets['gemini:weekly'], 0.4);
  for (let i = 1; i <= 10; i++) {
    const now = start + 30_000 * i;
    recordAccountQuota(data, first, { ...quota, readAt: now }, now);
    assert.equal(fallbackQuota(data, first, 'missing', now).readAt, now);
    assert.equal(needsStateSave(saved, data), i === 10);
  }
  const recent = { ...data };
  const next = start + 310_000;
  bucket.remaining = 0;
  recordAccountQuota(data, first, { ...quota, readAt: next }, next);
  assert.equal(needsStateSave(recent, data), true);
  assert.equal(needsStateSave(data, { ...data, settings: { minimal: true } }), true);
  assert.equal(needsStateSave(data, { ...data, activityPost: { text: 'New' } }), true);
  const beforeSwitch = { ...data };
  recordAccountQuota(data, second, { ...quota, readAt: next }, next);
  assert.equal(needsStateSave(beforeSwitch, data), true);
});

test('correcting a fast clock resumes sampling without accepting delayed older results', () => {
  const data = { quotaAccounts: {} };
  const start = Date.now();
  const now = start + 600_000;
  recordAccountQuota(data, first, reading(start, 0.8), start);
  const old = recordAccountQuota(data, first, reading(start + day, 0.7), start + day);
  const current = recordAccountQuota(data, first, reading(now, 0.5), now);
  assert.deepEqual(current.map(point => point.time), [start, now]);
  assert.deepEqual(quotaPatch(current, old.at(-1).time, true), { replace: true, points: current });
  assert.equal(recordAccountQuota(data, first, reading(start + 30_000, 0.6), now), current);
  assert.equal(fallbackQuota(data, first, 'no-quota', now).groups[0].buckets[0].remaining, 0.5);
});

test('an active account also retires expired points in inactive accounts without changing old snapshots', () => {
  const data = { quotaAccounts: {} };
  const start = Date.now();
  const poll = (key, days) => {
    const now = start + days * day;
    return recordAccountQuota(data, key, reading(now, 0.5), now);
  };
  poll(first, 0);
  const previous = poll(first, 14);
  poll(second, 32);
  assert.equal(previous.length, 2);
  assert.deepEqual(data.quotaAccounts[first].history, [previous[1]]);
  poll(second, 46);
  assert.equal(data.quotaAccounts[first], undefined);
  assert.deepEqual(fallbackQuota(data, first, 'no-quota', start + 46 * day).groups, []);
});

test('reordering windows does not create a new quota sample', () => {
  const data = { quotaAccounts: {} };
  const start = Date.now();
  const quota = reading(start, 0.8);
  quota.groups[0].buckets.push({ id: 'gemini-5h', remaining: 0.6, resetAt: start + 180_000 });
  const original = recordAccountQuota(data, first, quota, start);
  quota.groups[0].buckets.reverse();
  quota.readAt += 30_000;
  assert.equal(recordAccountQuota(data, first, quota, quota.readAt), original);
  quota.groups[0].buckets[0].remaining = 0.5;
  quota.readAt += 30_000;
  assert.equal(recordAccountQuota(data, first, quota, quota.readAt).length, 2);
});

test('restored quota cursors are unique and the cap keeps the newest valid samples', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'ag-quota-cursor-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const now = Date.now();
  const quotaHistory = Array.from({ length: 10_001 }, (_, i) => ({ time: now - i, buckets: { weekly: 0.5 } }));
  quotaHistory.push({ time: now - 1, buckets: { weekly: 0.4 } });
  await writeFile(join(dir, 'monitor.json'), JSON.stringify({ accountTag: first, quotaHistory }));
  const { history } = (await loadState(dir)).quotaAccounts[first];
  assert.equal(history.length, 10_000);
  assert.equal(history[0].time, now - 9999);
  assert.equal(history.at(-2).buckets.weekly, 0.4);
  assert.deepEqual(quotaPatch(history, now - 1, true).points, [quotaHistory[0]]);
});

test('a broken state file is preserved before saving recovered data', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'ag-recover-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const broken = '{"settings":';
  await writeFile(join(dir, 'monitor.json'), broken);
  const data = await loadState(dir);
  await saveState(dir, data);
  const backup = (await readdir(dir)).find(name => name.startsWith('monitor-corrupt-'));
  assert.equal(await readFile(join(dir, backup), 'utf8'), broken);
  assert.deepEqual(await loadState(dir), data);
});

test('restores only a verified account into the current card after a restart', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'ag-quota-cache-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const data = await loadState(dir);
  const now = Date.now();
  recordAccountQuota(data, first, reading(now - 1000, 0.4));
  recordAccountQuota(data, second, reading(now, 0));
  await saveState(dir, data);
  const disk = JSON.parse(await readFile(join(dir, 'monitor.json'), 'utf8'));
  assert.deepEqual(disk.quotaHistory, data.quotaAccounts[second].history);
  assert.equal(disk.quotaAccounts[second].history, undefined);
  const restored = await loadState(dir);
  const known = fallbackQuota(restored, first, 'no-quota');
  assert.equal(known.stale, true);
  assert.equal(known.error, 'no-quota');
  assert.equal(known.groups[0].buckets[0].remaining, 0.4);
  assert.equal(known.creditBalance, undefined);
  const unknown = fallbackQuota(restored, null, 'not-ready');
  assert.deepEqual(unknown.groups, []);
  assert.equal(unknown.readAt, null);
  assert.equal(unknown.previousReading.groups[0].buckets[0].remaining, 0);
  assert.equal(fallbackQuota(restored, 'c'.repeat(64), 'no-quota').previousReading, undefined);
  assert.equal(recordAccountQuota(restored, first, reading(now + 10, 0.35)).length, 2);
  const expired = fallbackQuota(restored, first, 'no-quota', now + 32 * 86400000);
  assert.deepEqual(expired.groups, []);
  assert.equal(expired.previousReading, undefined);
});

test('keeps legacy samples and settings when introducing the per-account cache', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'ag-quota-migrate-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const now = Date.now();
  const original = { time: now - 1000, buckets: { 'gemini-week': 0.6 }, resets: {} };
  await writeFile(join(dir, 'monitor.json'), JSON.stringify({
    accountTag: first, settings: { minimal: true }, quotaHistory: [original],
  }));
  const data = await loadState(dir);
  assert.deepEqual(data.quotaAccounts[first].history, [original]);
  assert.equal(data.settings.minimal, true);
  assert.equal(fallbackQuota(data, first, 'no-quota').readAt, null);
  assert.equal(recordAccountQuota(data, first, reading(now, 0.5)).length, 2);
  assert.deepEqual(recordAccountQuota(data, null, reading(now, 1)), []);
});
