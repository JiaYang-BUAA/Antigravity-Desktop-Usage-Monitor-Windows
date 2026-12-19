import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { refreshCadence, nextDelay, recoverAfterExit, resumed, retryWindowTimeout, createHeartbeat } from '../src/runtime.mjs';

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

test('one transient timeout on a live page is tolerated independently of another window', () => {
  assert.equal(resumed(5000,15000),false);
  assert.equal(resumed(5000,5000+7*3600_000),true);
  assert.equal(resumed(5000,4000),true);
  const first={connected:true}, second={connected:true};
  const timeout=new Error('DevTools command timed out');
  assert.equal(retryWindowTimeout(first,timeout),true);
  assert.equal(retryWindowTimeout(second,timeout),true);
  assert.equal(retryWindowTimeout(first,timeout),false);
  assert.equal(retryWindowTimeout(first,timeout),false);
  assert.equal(retryWindowTimeout(first,null),false);
  assert.equal(retryWindowTimeout(first,timeout),true);
  assert.equal(retryWindowTimeout({connected:false},timeout),false);
  assert.equal(retryWindowTimeout({connected:true},new Error('DevTools disconnected')),false);
  assert.equal(retryWindowTimeout(undefined,timeout),false);
});

test('startup heartbeat records worker identity and real mount state without session data',async t => {
  const directory=await mkdtemp(join(tmpdir(),'antigravity-health-'));
  t.after(()=>rm(directory,{recursive:true,force:true}));
  const heartbeat=createHeartbeat(directory,735,'0.2.4');
  const read=async()=>JSON.parse(await readFile(join(directory,'monitor-health.json'),'utf8'));
  await heartbeat(null,false,1000);
  assert.equal((await read()).state,'waiting-desktop');
  await heartbeat([],false,1001);
  assert.equal((await read()).state,'waiting-window');
  await heartbeat([{mounted:false,reason:'waiting-composer'}],false,1002);
  assert.equal((await read()).state,'waiting-composer');
  await heartbeat([{mounted:false,reason:'mount-failed'}],true,1003);
  assert.equal((await read()).state,'mount-failed');
  await heartbeat([{mounted:false,reason:'timeout'}],true,1004);
  assert.equal((await read()).state,'timeout');
  const windows=[{mounted:true,conversationId:'private'},{mounted:false}];
  await heartbeat(windows,false,1005);
  assert.deepEqual(await read(),{pid:process.pid,appPid:735,version:'0.2.4',at:1005,state:'quota-pending',windows:1});
  await heartbeat(windows,true,1006);
  await heartbeat(windows,true,2000);
  assert.equal((await read()).state,'mounted');
  assert.equal((await read()).at,1006);
  await heartbeat(windows,true,31006);
  assert.equal((await read()).at,31006);
  await heartbeat(windows,true,900);
  assert.equal((await read()).at,900);
  await createHeartbeat(join(directory,'absent'),735,'0.2.4')(null,false);
});

test('only a configured worker delegates recovery once with the actual app and exit window',async () => {
  const env = {SystemRoot:'C:/Windows', ANTIGRAVITY_MONITOR_PWSH:'PowerShell 7/pwsh.exe',
    ANTIGRAVITY_MONITOR_APP:'path with spaces/Antigravity.exe',ANTIGRAVITY_MONITOR_VERSION:'2.4.0'};
  let calls=0, free=0;
  function start(command,args,options) {
    calls++;
    assert.equal(command,join(env.SystemRoot,'System32','wscript.exe'));
    assert.deepEqual(args.slice(0,2),['//B','//NoLogo']);
    assert.ok(args[2].endsWith(join('scripts','launch-hidden.vbs')));
    assert.deepEqual(args.slice(3),[env.ANTIGRAVITY_MONITOR_PWSH,env.ANTIGRAVITY_MONITOR_APP,'2.4.0','123456']);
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
