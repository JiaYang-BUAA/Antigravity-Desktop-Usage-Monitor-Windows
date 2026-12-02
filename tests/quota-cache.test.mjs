import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fallbackQuota, loadState, recordAccountQuota, saveState } from '../src/state.mjs';

const first = 'a'.repeat(64);
const second = 'b'.repeat(64);

function reading(readAt, remaining) {
  return {
    readAt, plan: 'not persisted', creditBalance: 10,
    groups: [{ id: 'gemini', name: 'Gemini', buckets: [
      { id: 'gemini-week', name: 'Weekly', remaining, resetAt: readAt + 3600000, windowHours: 168 },
    ] }],
  };
}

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
