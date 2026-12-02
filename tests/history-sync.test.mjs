import {test} from 'node:test';
import assert from 'node:assert/strict';
import {quotaPatch} from '../src/history-sync.mjs';

test('stats sync skips unchanged history, appends new points and prunes expired rows', () => {
  const history = [20, 30, 40].map(time => ({time}));
  assert.equal(quotaPatch(history, 40, true), null);
  assert.deepEqual(quotaPatch(history, 30, true), {replace:false, from:20, points:[{time:40}]});
  assert.deepEqual(quotaPatch(history, 10, true), {replace:true, points:history});
  assert.deepEqual(quotaPatch(history, 40, false), {replace:true, points:history});
  assert.deepEqual(quotaPatch([], 40, true), {replace:true, points:[]});
  assert.equal(quotaPatch([], null, true), null);
});
