import assert from 'node:assert/strict';
import test from 'node:test';
import { checkForUpdate } from '../src/app-update.mjs';

const offline = async () => { throw new Error('Network unavailable'); };
const current = async () => ({ stdout: '{"status":"current"}\r\n' });

test('a GitHub limit respects the server reset and retains a previously staged update', async () => {
  const nextCheckAt = Date.now() + 600_000;
  const limited = async () => ({ stdout: JSON.stringify({ status: 'rate-limited', nextCheckAt }) });
  assert.deepEqual(await checkForUpdate(limited), { status: 'rate-limited', nextCheckAt });
  const ready = { status: 'ready', version: '1.2.3' };
  assert.deepEqual(await checkForUpdate(limited, ready), { ...ready, nextCheckAt });
  assert.equal((await checkForUpdate(current, await checkForUpdate(limited))).status, 'current');
});

test('a failed check retries after a minute, backs off, and recovers to hourly checks', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: 1000 });
  let state;
  for (const minutes of [1, 2, 4, 8, 16, 32, 60, 60]) {
    state = await checkForUpdate(offline, state);
    assert.equal(state.status, 'unavailable');
    assert.equal(state.nextCheckAt, Date.now() + minutes * 60_000);
    t.mock.timers.tick(minutes * 60_000);
  }
  state = await checkForUpdate(current, state);
  assert.deepEqual(state, { status: 'current', nextCheckAt: Date.now() + 3_600_000 });
  assert.equal((await checkForUpdate(offline, state)).retryMinutes, 1);
});

test('an unsuccessful recheck keeps an already downloaded update visible', async () => {
  const ready = await checkForUpdate(async () => ({ stdout: '{"status":"ready","version":"1.2.3"}' }));
  const state = await checkForUpdate(offline, ready);
  assert.equal(state.status, 'ready');
  assert.equal(state.version, '1.2.3');
  assert.equal(state.retryMinutes, 1);
});
