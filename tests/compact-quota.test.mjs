import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, readdir, rm, stat, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { loadState, saveState } from '../src/state.mjs';
import { quotaPatch, recentSamples, unpackQuota } from '../src/history-sync.mjs';

const account = 'a'.repeat(64), other = 'b'.repeat(64);
const now = Date.now();
const history = Array.from({length:100}, (_, i) => ({
  time:now - (100-i)*60000,
  buckets:{'gemini-5h':i/100, 'gemini-weekly':0},
  resets:{'gemini-5h':now+7200000, 'gemini-weekly':null},
}));
const file = 'monitor.json', archive = 'quota-history-v1.json';
async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(),'ag-quota-blocks-'));
  t.after(() => rm(dir,{recursive:true, force:true}));
  await writeFile(join(dir,file),JSON.stringify({accountTag:account, quotaHistory:history, settings:{minimal:true}}));
  return dir;
}

test('full quota transfers preserve changing columns, old reset formats, zeros and cursor deltas', async () => {
  const points = [...history, {time:now+1,buckets:{legacy:1}}, {time:now+2,buckets:{legacy:0},resets:{}},
    {time:now+3,buckets:{['__proto__']:0.7},resets:{['__proto__']:null}}];
  const transfer = JSON.stringify(quotaPatch(points,null,false));
  assert.ok(transfer.length < JSON.stringify(points).length * 0.6);
  const patch = JSON.parse(transfer);
  assert.equal(patch.replace,true);
  assert.deepEqual(unpackQuota(patch.blocks),points);
  const source = await readFile(new URL('../assets/monitor.js',import.meta.url),'utf8');
  const decode = runInNewContext(source.slice(source.indexOf('  function readQuotaBlocks('),
    source.indexOf('  window[key] = {')) + 'readQuotaBlocks');
  assert.deepEqual(JSON.parse(JSON.stringify(decode(patch.blocks))),points);
  assert.equal(quotaPatch(points,now+3,true),null);
  assert.deepEqual(quotaPatch(points,now+2,true).points,[points.at(-1)]);
  assert.deepEqual(quotaPatch(points,now+2,false),patch);
});

test('archive survives a legacy launcher rewrite and only merges within the same account',async t => {
  const dir = await fixture(t);
  const data = await loadState(dir);
  assert.equal(data.quotaMigrationPending,true);
  const inactive = history.map(({time}) => ({time,buckets:{private:0.8}}));
  data.quotaAccounts[other] = {history:inactive,reading:null};
  await saveState(dir,data);
  const small = JSON.parse(await readFile(join(dir,file),'utf8'));
  assert.deepEqual(small.quotaHistory,history.slice(-recentSamples));
  assert.deepEqual(small.quotaAccounts[other].history,inactive.slice(-recentSamples));
  const {quotaMigrationPending,...afterMigration} = data;
  assert.deepEqual(await loadState(dir),afterMigration);
  const extra = {time:now+3,buckets:{new:0.33}};
  await writeFile(join(dir,file),JSON.stringify({accountTag:account,quotaHistory:[...small.quotaHistory,extra]}));
  const restored = await loadState(dir);
  assert.deepEqual(restored.quotaAccounts[account].history,[...history,extra]);
  assert.deepEqual(restored.quotaAccounts[other].history,inactive);
  await saveState(dir,restored);
  assert.deepEqual(await loadState(dir),restored);
});

test('only quota changes rewrite a healthy archive and an interrupted migration keeps the full original',async t => {
  const dir = await fixture(t);
  const data = await loadState(dir);
  const target = join(dir,archive);
  await mkdir(target);
  await assert.rejects(saveState(dir,data));
  assert.deepEqual(JSON.parse(await readFile(join(dir,file),'utf8')).quotaHistory,history);
  await rm(target,{recursive:true});
  await saveState(dir,data);
  const restored = await loadState(dir);
  const original = await stat(target,{bigint:true});
  await saveState(dir,{...restored,settings:{language:'en'}});
  const saved = await stat(target,{bigint:true});
  assert.equal(saved.ino,original.ino);
  assert.equal(saved.mtimeNs,original.mtimeNs);
  await unlink(target);
  await saveState(dir,restored);
  assert.deepEqual(await loadState(dir),restored);
});

test('a damaged or missing archive keeps recent points and reports the gap',async t => {
  const dir = await fixture(t);
  await saveState(dir,await loadState(dir));
  const target = join(dir,archive);
  const invalid = '{"version":1,"accounts":{"' + account + '":[{"ids":["a"],"resets":null,"rows":[[0]]}]}}';
  await writeFile(target,invalid);
  const restored = await loadState(dir);
  assert.equal(restored.quotaArchiveError,true);
  assert.deepEqual(restored.quotaAccounts[account].history,history.slice(-recentSamples));
  const backup = (await readdir(dir)).find(name=>name.startsWith('quota-history-corrupt-'));
  assert.equal(await readFile(join(dir,backup),'utf8'),invalid);
  await unlink(target);
  assert.equal((await loadState(dir)).quotaArchiveError,true);
});
