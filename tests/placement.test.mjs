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
  let slot = {
    nextElementSibling: {id:'antigravity-usage-monitor', isConnected:true},
    parentElement: { parentElement: footer },
    closest: () => footer,
    getAttribute: () => 'Select model, current: Gemini Helium Extra High. Applies to /btw and messages sent after this turn',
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
    setTimeout, clearTimeout,
    document: { createElement: () => ({}), head: { append() {} }, querySelectorAll: () => [box] },
    MutationObserver: class { observe() {} },
    getComputedStyle: () => ({ display: 'flex', flexDirection: 'row' }),
  });
  const placement = window.__antigravityUsagePlacement;
  const initial = placement.inspect();
  assert.equal(initial.model, 'Gemini Helium Extra High');
  slot.getAttribute = () => '选择模型，当前为：Gemini Helium Extra High。适用于 /btw 和后续消息';
  assert.equal(placement.inspect().model, initial.model);
  slot.getAttribute = () => 'Select model, current: Gemini Helium Extra High';
  assert.equal(initial.needsSnapshot, true);
  assert.equal(placement.show(initial, {}), true);
  assert.equal(placement.inspect().needsSnapshot, false);
  slot = {...slot};
  assert.equal(placement.inspect().needsSnapshot, true);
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

async function fakeComposer() {
  const source = await readFile(new URL('../assets/placement.js', import.meta.url), 'utf8');
  const fixture = {now:0, ready:false, visible:true, mounts:0, updates:0, wakes:0};
  const listeners = new Map(), timers = new Map();
  const events = {
    addEventListener(type,fn) { listeners.set(type,fn); },
    removeEventListener(type,fn) { if (listeners.get(type) === fn) listeners.delete(type); },
  };
  const footer = {};
  const slot = {
    nextElementSibling: {id:'antigravity-usage-monitor', isConnected:true},
    parentElement: {parentElement:footer}, closest:()=>footer, getAttribute:()=>null,
  };
  const box = {
    querySelector:()=>slot, closest:()=>null, contains:element=>element===footer,
    checkVisibility:()=>fixture.visible,
  };
  const document = {
    ...events, hidden:false, createElement:()=>({remove(){}}), head:{append(){}},
    querySelectorAll:selector=>selector.includes('agent-input-box') ? [box] : [],
  };
  const window = {
    ...events,
    __antigravityMonitorViewChanged() {fixture.wakes++;},
    __antigravityUsageMonitor:{
      prepareContext(){}, unmount(){}, dispose(){}, getSettings(){}, getDemand(){},
      mount(){fixture.mounts++; return fixture.ready;},
      update(){fixture.updates++;},
    },
  };
  runInNewContext(source, {
    document, window, Date:{now:()=>fixture.now},
    MutationObserver:class {observe(){} disconnect(){}},
    getComputedStyle:()=>({display:'flex',flexDirection:'row'}),
    setTimeout(fn,delay){timers.set(fn,fixture.now+delay);return fn;},
    clearTimeout(fn){timers.delete(fn);},
  });
  function tick(at) {
    fixture.now=at;
    for (const [fn,time] of timers) if (time<=at) {timers.delete(fn);fn();}
  }
  return {fixture,slot,document,placement:window.__antigravityUsagePlacement,listeners,timers,tick};
}

test('a slot alone never acknowledges failed, detached or misplaced hosts', async () => {
  const {fixture,slot,placement,timers} = await fakeComposer();
  const view = placement.inspect();
  assert.equal(view.ready,false);
  assert.equal(view.reason,'mount-failed');
  assert.equal(placement.show(view,{}),false);
  fixture.ready=true;
  slot.nextElementSibling.isConnected=false;
  assert.equal(placement.inspect().ready,false);
  slot.nextElementSibling={id:'other',isConnected:true};
  assert.equal(placement.show(view,{}),false);
  assert.equal(fixture.updates,0);
  slot.nextElementSibling={id:'antigravity-usage-monitor',isConnected:true};
  assert.equal(placement.inspect().ready,true);
  assert.equal(timers.size,0);
  assert.equal(placement.show(view,{}),true);
  assert.equal(fixture.updates,1);
});

test('failed mounts retry only at 250ms, 1s, 3s until resumed or restored', async () => {
  const {fixture,placement,timers,listeners,tick} = await fakeComposer();
  assert.equal(fixture.mounts,1);
  for (const [i,at] of [250,1000,3000].entries()) {
    tick(at-1);
    assert.equal(fixture.mounts,1+i);
    tick(at);
    assert.equal(fixture.mounts,2+i);
  }
  placement.inspect();
  assert.equal(timers.size,0);
  fixture.visible=false;
  placement.inspect();
  fixture.visible=true;
  placement.inspect();
  assert.equal(timers.size,1);
  tick(3250);
  tick(4000);
  tick(6000);
  assert.equal(timers.size,0);
  tick(7*3600*1000);
  placement.inspect();
  assert.equal(timers.size,1);
  fixture.ready=true;
  tick(fixture.now+250);
  assert.equal(fixture.wakes,1);
  assert.equal(timers.size,0);
  assert.equal(placement.inspect().needsSnapshot,true);
  fixture.visible=false;
  assert.equal(placement.inspect().reason,'waiting-composer');
  assert.equal(timers.size,1);
  placement.dispose();
  assert.equal(timers.size,0);
  assert.equal(listeners.size,0);
});

test('hiding suspends retries and a visible focus or pageshow rechecks the composer', async () => {
  const {fixture,document,placement,listeners,timers} = await fakeComposer();
  document.hidden=true;
  listeners.get('visibilitychange')();
  assert.equal(timers.size,0);
  placement.inspect();
  assert.equal(timers.size,0);
  document.hidden=false;
  listeners.get('pageshow')();
  assert.equal(timers.size,1);
  fixture.ready=true;
  listeners.get('focus')();
  assert.equal(timers.size,0);
  assert.equal(placement.inspect().reason,'mounted');
});
