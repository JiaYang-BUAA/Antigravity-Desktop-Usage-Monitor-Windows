import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {recordCredits,readCreditBooks} from '../src/credits.mjs';
import {loadState,saveState,needsStateSave} from '../src/state.mjs';

const a = 'a'.repeat(64), b = 'b'.repeat(64);
const start = new Date().setHours(0,0,0,0);
const read = (state,key,readAt,creditBalance) =>
  recordCredits(state,key,{readAt,creditBalance},readAt);

test('only estimate across distinct verified readings within one account and local day', () => {
  const store = {};
  assert.equal(read(store,null,start,10),null);
  assert.equal(read(store,a,start,null),null);
  assert.equal(recordCredits(store,a,{readAt:start,stale:true,creditBalance:15},start),null);
  assert.equal(read(store,a,start,10).spent,null);
  assert.equal(read(store,a,start,10).spent,null);
  assert.equal(read(store,b,start+1,25).spent,null);
  const next = read(store,a,start+2,7);
  assert.equal(next.spent,3);
  assert.equal(next.delta,-3);
  assert.equal(read(store,b,start+3,0).spent,25);
  assert.equal(read(store,a,start+4,10).spent,null);
  assert.equal(read(store,a,start+5,4).spent,null);
  const newDay = new Date(start).setDate(new Date(start).getDate()+1);
  const current = read(store,a,newDay,3);
  assert.equal(current.delta,-1);
  assert.equal(current.spent,null);
  assert.equal(current.days.length,2);
  assert.equal(read(store,a,newDay+1,3).spent,0);
  const conflict = read(store,a,newDay+1,1);
  assert.equal(conflict.uncertain,true);
  assert.equal(conflict.spent,null);
});

test('credit ledger persists confirmation, ignores invalid data, and skips redundant writes', async t => {
  const dir = await mkdtemp(join(tmpdir(),'ag-credits-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const store = await loadState(dir);
  const yesterday = new Date(start-1).setHours(12,0,0,0);
  read(store,a,yesterday,3);
  const initial = {...store};
  read(store,a,yesterday+100,3);
  assert.equal(needsStateSave(initial,store),true);
  const confirmed = {...store};
  read(store,a,yesterday+200,3);
  assert.equal(needsStateSave(confirmed,store),false);
  read(store,a,yesterday+300,0);
  assert.equal(needsStateSave(confirmed,store),true);
  await saveState(dir,store);
  const next = await loadState(dir);
  assert.deepEqual(next.creditBooks,store.creditBooks);
  assert.equal(read(next,a,start,0).days[0].spent,3);
  assert.deepEqual(readCreditBooks({invalid:store.creditBooks[a],[a]:[null,{first:0,last:0,open:30,balance:2}]}),{});
});
