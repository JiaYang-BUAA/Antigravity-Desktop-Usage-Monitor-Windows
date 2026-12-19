import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';

const source = await readFile(new URL('../assets/monitor.js', import.meta.url), 'utf8');
const start = source.indexOf('  function localDay(');
const end = source.indexOf('  const chartDrawers', start);
assert.ok(start > 0 && end > start);
const state = {finite:Number.isFinite, rangeDays:7, customDates:null};
const calendar = runInNewContext(source.slice(start, end) +
  '({historyPeriod, dateKey, historyTokens, parseDates, trendBars, statsRange, analyticsForRange, timeBuckets, usageHighlights, ranked, cacheShare})', state);
const {historyPeriod, dateKey, historyTokens, parseDates, trendBars} = calendar;
const now = +new Date(2026, 11, 13, 16, 27);
const ago = (days, hour = 0) => +new Date(2026, 11, 13 - days, hour);

test('UI requests stable local day boundaries and ignores stale session rows during a range change', () => {
  state.rangeDays = 7;
  const first = calendar.statsRange(now);
  assert.equal(first.start, ago(6));
  assert.equal(first.end, ago(-1));
  assert.equal(first.end, calendar.statsRange(now + 3600000).end);
  state.rangeDays = -1;
  state.customDates = parseDates('2026-12-09','2026-12-11',now);
  const dates = calendar.statsRange(now);
  assert.equal(dates.start, ago(4));
  assert.equal(dates.end, ago(1));
  state.rangeDays = 0;
  assert.equal(calendar.statsRange(now).start, 0);
  const archive = [{time:ago(2),total:8}];
  const stale = calendar.analyticsForRange(archive,{...first,rows:[{id:'a'}]},dates,null);
  assert.equal(stale.ready, false);
  assert.equal(stale.records, archive);
  assert.equal(stale.rows.length, 0);
});

test('ranking keeps each session together across days and models, including unlabeled rows', () => {
  const rows = [
    {id:'a',model:'x',total:10, input:0,cache:9,output:1},
    {id:'a',model:null,total:30,input:25,cache:null,output:5},
    {id:'b',model:'x',total:100,input:80,cache:11,output:9},
    {id:'a',model:'y',total:65,input:10,cache:50,output:5},
  ];
  const hours = [{time:ago(1),model:'x',total:110},{time:ago(0),model:null,total:30}];
  const bounds = calendar.statsRange(now);
  const top = calendar.ranked(rows, "id")[0];
  assert.equal(top.id, 'a');
  assert.equal(top.total, 105);
  assert.equal(calendar.ranked(rows, "model")[0].total, 110);
  const selected = calendar.analyticsForRange([], {...bounds,rows,hours}, bounds, 'x');
  assert.equal(selected.records[0].total, 110);
  assert.equal(selected.filtered.length, 2);
  assert.equal(calendar.cacheShare(selected.filtered), 20/100);
  assert.equal(calendar.cacheShare(rows), null);
  const unknown = calendar.analyticsForRange([], {...bounds,rows,hours}, bounds, '');
  assert.equal(unknown.filtered.length,1);
  assert.equal(unknown.records[0].total,30);
});

test('hourly, weekly and monthly buckets cover each observed hour exactly once', () => {
  for (const days of [1, 7, 30, 90, 180, 365, 500]) {
    const range = historyPeriod(days, null, [], now);
    const records = Array.from({length:days}, (_,i) => ({time:ago(days-i-1, 3), total:i+1}));
    records.push({time:ago(0, 14), total:3*days});
    const rows = calendar.timeBuckets(records,range);
    assert.equal(rows[0].day, range.start);
    assert.equal(rows.flatMap(row=>row.records).length, days+1);
    for (const row of rows) assert.ok(row.records.every(hour=>hour.time>=row.day && hour.time<row.until));
    assert.ok(rows.length<=60);
    const highlights = calendar.usageHighlights(records);
    assert.equal(highlights.days, days);
    assert.equal(highlights.mean, (days+1)/2 + 3);
    assert.equal(highlights.peak, days>5 ? 3 : 14);
  }
  const stats = calendar.usageHighlights([{time:ago(0),total:0},{time:ago(1),total:null}]);
  assert.equal(stats.days,0);
  assert.equal(stats.total,0);
  assert.equal(stats.peak,null);
  assert.equal(stats.mean,null);
});

test('hourly pages cover 30 local dates once and distinguish zero from unavailable hours', () => {
  const heatStart = source.indexOf('  function heatRows(');
  const heatEnd = source.indexOf('  function statPoint(', heatStart);
  const heatRows = runInNewContext(source.slice(start, end) + source.slice(heatStart, heatEnd) + 'heatRows', state);
  const period = historyPeriod(30, null, [], now);
  const history = [{time:ago(30,10),total:11},{time:ago(29,11),total:0},{time:ago(1,9),total:42}];
  const pages = [0,1,2,3,4].map(page => heatRows(period, history, page));
  assert.equal(pages[4].length, 2);
  assert.equal(new Set(pages.flat().map(r=>r.day)).size, 30);
  assert.equal(pages[4][0].hours[10], null);
  assert.equal(pages[4][0].hours[11], 0);
  assert.equal(pages[0][5].hours[9], 42);
});

test('stats ranges include today and count local calendar days, including leap day', () => {
  for (const days of [1, 7, 30, 90, 180, 365]) {
    const range = historyPeriod(days, null, [], now);
    assert.equal(range.start, ago(days - 1));
    assert.equal(range.end, now);
    assert.equal(range.span, days);
  }
  const custom = parseDates('2024-02-28', '2024-03-01', now);
  const period = historyPeriod(-1, custom, [], now);
  assert.equal(period.span, 3);
  assert.equal(dateKey(period.end), '2024-03-01');
  assert.equal(period.end + 1, +new Date(2024, 2, 2));
  for (const dates of [['2026-02-29','2026-03-01'], ['2026-12-13','2026-12-12'],
    ['2026-12-12','2026-12-14'], ['',''], ['invalid','2026-12-12']]) {
    assert.equal(parseDates(...dates, now), null);
  }
});

test('custom dates exclude both neighboring days, preserve true zero and omit absent hours', () => {
  const dates = parseDates('2026-12-08','2026-12-08',now);
  const range = historyPeriod(-1, dates, [], now);
  const points = historyTokens([
    {time:ago(6,23), total:99}, {time:ago(5),total:0}, {time:ago(5,5),total:null},
    {time:ago(5,23),total:46}, {time:ago(4),total:88},
  ], range);
  assert.equal(points.length, 2);
  assert.equal(points[0][1], 0);
  assert.equal(points[1][1], 46);
});

test('weekly and monthly bars sum only recorded days and preserve the ungrouped table', () => {
  const records = [
    {time:ago(0),total:1}, {time:ago(0,17),total:99}, {time:ago(360),total:12},
    {time:ago(364),total:5}, {time:ago(364,11),total:8}, {time:ago(510),total:3}
  ];
  const year = historyPeriod(365,null,records,now);
  const daily = historyTokens(records,year);
  const bars = trendBars(daily,year);
  assert.equal(bars.length, 2);
  assert.equal(bars[0][1], 25);
  assert.equal(bars[1][1], 1);
  assert.equal(daily.length, 3);
  const all = historyPeriod(0,null,records,now);
  assert.equal(all.start, ago(510));
  const monthly = trendBars(historyTokens(records,all),all);
  assert.equal(monthly.length, 3);
  assert.equal(monthly.reduce((sum,b) => sum+b[1],0), 29);
  assert.equal(monthly[0][0], all.start);
  assert.equal(historyPeriod(0,null,[],now).span, 1);
});
