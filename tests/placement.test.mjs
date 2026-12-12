import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

test('a replaced composer requests fresh data even when navigation ends on the same model and conversation', async () => {
  const source = await readFile(new URL('../assets/placement.js', import.meta.url), 'utf8');
  const first = '11111111-1111-1111-1111-111111111111';
  let id = first;
  let visible = true;
  let updates = 0;
  const footer = {};
  const slot = {
    parentElement: { parentElement: footer },
    closest: () => footer,
    getAttribute: () => 'Select model, current: Gemini 4 Neon',
  };
  const box = {
    querySelector: () => slot,
    closest: selector => selector.includes('conversation-view') ? { getAttribute: () => id } : null,
    contains: element => element === footer,
    checkVisibility: () => visible,
  };
  const window = {
    __antigravityUsageMonitor: {
      prepareContext() {}, unmount() {}, mount: () => true,
      update() { updates++; },
      getDemand: () => ({ statsOpen: false }),
      getSettings: () => ({ refreshSeconds: 30 }),
    },
  };
  runInNewContext(source, {
    window,
    document: { createElement: () => ({}), head: { append() {} }, querySelectorAll: () => [box] },
    MutationObserver: class { observe() {} },
    getComputedStyle: () => ({ display: 'flex', flexDirection: 'row' }),
  });
  const placement = window.__antigravityUsagePlacement;
  const initial = placement.inspect();
  assert.equal(initial.needsSnapshot, true);
  assert.equal(placement.show(initial, {}), true);
  assert.equal(placement.inspect().needsSnapshot, false);
  id = '22222222-2222-2222-2222-222222222222';
  assert.equal(placement.show(initial, {}), false);
  assert.equal(updates, 1);
  id = first;
  assert.equal(placement.inspect().needsSnapshot, true);
  assert.equal(placement.show(initial, {}), true);
  visible = false;
  assert.equal(placement.inspect().ready, false);
  visible = true;
  assert.equal(placement.inspect().needsSnapshot, true);
  assert.equal(placement.inspect().settings.refreshSeconds, 30);
});
