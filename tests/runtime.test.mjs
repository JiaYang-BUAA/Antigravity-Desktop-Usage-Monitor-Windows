import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { refreshCadence, nextDelay, recoverAfterExit } from '../src/runtime.mjs';

test('idle, minimized, active, restored and disconnected windows use bounded polling', () => {
  const visible = {mounted:true,notifies:true};
  const hidden = {...visible,hidden:true};
  const fast = {poll:1500,scan:3500};
  assert.deepEqual(refreshCadence([hidden],true),fast);
  assert.deepEqual(refreshCadence([hidden],false,true),fast);
  assert.deepEqual(refreshCadence([{mounted:true}],false),fast);
  assert.deepEqual(refreshCadence([],false),fast);
  assert.deepEqual(refreshCadence([hidden,visible],false),{poll:4000,scan:10000});
  const idle = refreshCadence([hidden],false);
  assert.deepEqual(idle,{poll:10000,scan:25000});
  assert.equal(nextDelay(5000,idle,[null,5500,18000]),500);
  assert.equal(nextDelay(5000,idle,[4999,NaN]),0);
  assert.equal(nextDelay(5000,idle,[null,undefined]),10000);
});

test('only a configured worker delegates recovery once with the actual app and exit window',async () => {
  const env = {ANTIGRAVITY_MONITOR_PWSH:'PowerShell 7/pwsh.exe',
    ANTIGRAVITY_MONITOR_APP:'path with spaces/Antigravity.exe',ANTIGRAVITY_MONITOR_VERSION:'2.4.0'};
  let calls=0, free=0;
  function start(command,args,options) {
    calls++;
    assert.equal(command,env.ANTIGRAVITY_MONITOR_PWSH);
    assert.deepEqual(args.slice(-6),['-AntigravityExe',env.ANTIGRAVITY_MONITOR_APP,'-PreviousVersion','2.4.0','-LastSeenMs','123456']);
    assert.deepEqual(options,{windowsHide:true,detached:true,stdio:'ignore'});
    const child = new EventEmitter();
    child.unref = () => free++;
    queueMicrotask(()=>child.emit('spawn'));
    return child;
  }
  await recoverAfterExit(123456,{env:{},start});
  assert.equal(calls,0);
  await recoverAfterExit(123456,{env,start});
  assert.equal(calls,1);
  assert.equal(free,1);
});
