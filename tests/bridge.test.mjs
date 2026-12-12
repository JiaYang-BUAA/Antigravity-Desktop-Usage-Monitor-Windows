import assert from 'node:assert/strict';
import { test } from 'node:test';
import { listPages, PageSession, selectPages } from '../src/cdp.mjs';
import { addQuotaSample } from '../src/state.mjs';

test('rejects a process-wide proxy without a loopback bypass before CDP connects', async () => {
  const environment = {
    NODE_USE_ENV_PROXY: '1',
    HTTP_PROXY: 'http://127.0.0.1:1',
    no_proxy: 'example.invalid',
    NO_PROXY: 'example.invalid',
  };
  const before = Object.fromEntries(Object.keys(environment).map(key => [key, process.env[key]]));
  try {
    Object.assign(process.env, environment);
    await assert.rejects(listPages(1, []), { code: 'loopback-proxy-not-excluded' });
  } finally {
    for (const [key, value] of Object.entries(before)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

test('only attaches to verified local Hub targets', () => {
  const allowed = {
    type: 'page',
    id: 'ABC',
    url: 'https://127.0.0.1:12340/',
    webSocketDebuggerUrl: 'ws://127.0.0.1:12341/devtools/page/ABC',
  };
  const currentHub = { ...allowed, url: 'http://127.0.0.1:12340/c/abc' };
  const targets = [
    null,
    allowed,
    currentHub,
    { ...allowed, url: 'http://127.0.0.1:43210/c/abc' },
    { ...allowed, url: 'http://example.com:12340/c/abc' },
    { ...allowed, url: 'http://user@127.0.0.1:12340/' },
    { ...allowed, url: 'ws://127.0.0.1:12340/' },
    { ...allowed, type: 'iframe' },
    { ...allowed, url: 'https://example.com:12340/' },
    { ...allowed, url: 'https://127.0.0.1:23456/' },
    { ...allowed, webSocketDebuggerUrl: 'ws://127.0.0.1:12341/devtools/page/DEF' },
    { ...allowed, webSocketDebuggerUrl: 'ws://127.0.0.1:12342/devtools/page/ABC' },
    { ...allowed, webSocketDebuggerUrl: 'ws://127.0.0.1:12341/devtools/page/ABC?redirect=1' },
  ];
  assert.deepEqual(selectPages(targets, 12341, [12340]), [allowed, currentHub]);
});

test('a page closing during connect or evaluation releases pending work immediately', async t => {
  class Socket extends EventTarget {
    static OPEN = 1;
    static CLOSING = 2;
    readyState = 0;
    open() { this.readyState = 1; this.dispatchEvent(new Event('open')); }
    close() { this.readyState = 3; this.dispatchEvent(new Event('close')); }
    send() { this.dispatchEvent(new MessageEvent('message', { data: 'null' })); }
  }
  const saved = globalThis.WebSocket;
  globalThis.WebSocket = Socket;
  t.after(() => { globalThis.WebSocket = saved; });
  const target = { url: 'https://127.0.0.1:12340/' };
  const early = new PageSession(target);
  const connecting = early.evaluate('true');
  early.close();
  await assert.rejects(connecting, /connection failed/);
  const page = new PageSession(target);
  page.socket.open();
  assert.equal(page.connected, true);
  const evaluation = page.evaluate('true');
  await Promise.resolve();
  assert.equal(page.pending.size, 1);
  page.close();
  await assert.rejects(evaluation, /disconnected/);
  assert.equal(page.pending.size, 0);
  assert.equal(page.closed, true);
});

test('samples successful quota, preserves zero and records reset changes', () => {
  const time = Date.now();
  const quota = {
    readAt: time - 1000,
    groups: [{ buckets: [{ id: 'gemini-5h', remaining: 0, resetAt: time + 3000 }] }],
  };
  const first = addQuotaSample([], quota, time);
  assert.equal(first[0].buckets['gemini-5h'], 0);
  assert.equal(addQuotaSample(first, { ...quota, readAt: time }, time), first);
  assert.equal(addQuotaSample(first, { ...quota, readAt: time, stale: true }, time), first);
  const reset = {
    readAt: time,
    groups: [{ buckets: [{ id: 'gemini-5h', remaining: 0, resetAt: time + 4000 }] }],
  };
  assert.equal(addQuotaSample(first, reset, time).length, 2);
});
