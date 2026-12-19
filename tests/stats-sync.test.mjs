import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {runInNewContext} from 'node:vm';
import {hourPatch,breakdownPatch} from '../src/history-sync.mjs';

const client = await readFile(new URL('../assets/monitor.js',import.meta.url),'utf8');
const {mergeHours,mergeBreakdown} = runInNewContext(client.slice(
  client.indexOf('  function mergeHours('),client.indexOf('  window[key] = {'))+'({mergeHours,mergeBreakdown})');
const plain = data => JSON.parse(JSON.stringify(data));

test('each window acknowledges its own hours, including corrections and deletions', () => {
  const rows = Array.from({length:8760},(_,time)=>({time,total:10,input:4,cache:5,output:1}));
  const initial = {key:'1',history:rows};
  const history = [...rows.slice(1),{time:8760,total:4}];
  history[45] = {...history[45],cache:4,input:5};
  const next = {key:'2',history};
  const patch = hourPatch(initial,'1',next);
  assert.equal(patch.rows.length,2);
  assert.deepEqual(patch.removed,[0]);
  assert.deepEqual(plain(mergeHours(rows,'1',patch)),history);
  assert.equal(mergeHours(rows,'other',patch),null);
  assert.equal(hourPatch(next,'2',next),null);
  assert.equal(hourPatch(next,'1',next).replace,true);
  assert.equal(hourPatch(null,null,next).rows,history);
});

test('attribution updates rebase on range changes and reject stale responses', () => {
  const previous = {key:'1',start:0,end:2,rows:[1,2,3,4],hours:[1,2]};
  for (const rows of [[1,2,3,4],[1,3,4],[0,1,2,3,4],[1,2,4,5],[],[1,2,3,4,5]]) {
    const next = {...previous,key:'2',rows,hours:[2,1]};
    const patch = breakdownPatch(previous,'1',next);
    assert.deepEqual(plain(mergeBreakdown(previous,patch)),next);
    assert.equal(mergeBreakdown(next,patch),null);
    assert.equal(breakdownPatch(previous,'0',next).replace,true);
    assert.equal(breakdownPatch(previous,'1',{...next,end:3}).replace,true);
    assert.equal(breakdownPatch(next,'2',next),null);
  }
});
