import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, readFile, writeFile, rm, mkdir, rmdir} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {UsageArchive, usageSummary} from '../src/usage-archive.mjs';
import {WindowRefresh} from '../src/history-sync.mjs';

const at = (d,h=12) => +new Date(2026,11,d,h);
const now = at(13,13);
const hour = (d,total,h) => ({time:at(d,h),total,secret:'not stored'});
const store = (rows,revision=1) => ({allHours:()=>rows,revision});
async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(),'antigravity-hours-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  return {dir,file:join(dir,'token-hours.json'),archive:await new UsageArchive(dir).load()};
}

test('closed hours persist once across scans, restarts and source loss',async t=>{
  const {archive,dir,file} = await fixture(t);
  const s = store([hour(-100,40),hour(12,10),hour(13,3,13)]);
  const view = archive.view(s,now);
  assert.equal(view.totals.all,53);
  assert.equal(view.totals.week,13);
  assert.equal(view.totals.today,3);
  assert.equal(view.stats.length,2);
  assert.equal(archive.view(s,now+200),view);
  await archive.flush();
  const raw = await readFile(file,'utf8');
  assert.ok(!raw.includes('secret'));
  assert.deepEqual(JSON.parse(raw).hours.map(b=>b.total),[40,10]);
  const later = at(13,14);
  assert.equal(archive.view(s,later).totals.all,53);
  await archive.flush();
  const reloaded = await new UsageArchive(dir).load();
  const live = store([hour(12,20),hour(13,2,13)]);
  assert.equal(reloaded.view(live,later).totals.all,63);
  await reloaded.flush();
  const again = await new UsageArchive(dir).load();
  assert.equal(again.view(store([]),later).totals.all,63);
  assert.equal(again.view(s,later+86400000).totals.today,null);
});

test('corrupt archives remain intact and write failures retry without adding twice',async t=>{
  const {archive,dir,file} = await fixture(t);
  const s = store([hour(12,42)]);
  await mkdir(file);
  archive.view(s,now);
  await archive.flush(now);
  assert.equal(archive.error,true);
  await rmdir(file);
  await archive.flush(now+31000);
  assert.equal(archive.error,false);
  assert.equal(JSON.parse(await readFile(file,'utf8')).hours[0].total,42);
  await writeFile(file,'{');
  const broken = await new UsageArchive(dir).load();
  assert.equal(broken.view(s,now).totals.all,42);
  assert.equal(broken.error,true);
  await broken.flush();
  assert.equal(await readFile(file,'utf8'),'{');
});

test('streaks use distinct local dates, skip gaps, preserve yesterday and ignore the future',()=>{
  const rows = [hour(6,1),hour(6,4,22),hour(7,2),hour(8,3),hour(10,0),hour(11,4),hour(12,1),hour(14,20)];
  assert.deepEqual(usageSummary(rows,now),{all:15,week:10,today:null,currentStreak:2,longestStreak:3});
  assert.equal(usageSummary(rows,at(14,9)).currentStreak,0);
  assert.equal(usageSummary([],now).currentStreak,null);
  assert.equal(usageSummary([hour(13,0)],now).longestStreak,0);
});

test('a stalled window never blocks another and receives only the newest pending refresh',async ()=>{
  const calls = [];
  const gate = Promise.withResolvers();
  const windows = new WindowRefresh(async ({id,n})=>{
    calls.push(id+n);
    if (n===1) await gate.promise;
  });
  const slow = windows.schedule({id:'a',n:1});
  windows.schedule({id:'a',n:2});
  windows.schedule({id:'a',n:3});
  await windows.schedule({id:'b',n:4});
  await windows.schedule({id:'b',n:5});
  assert.deepEqual(calls,['a1','b4','b5']);
  gate.resolve();
  await slow;
  assert.deepEqual(calls,['a1','b4','b5','a3']);
  await windows.stop();
});
