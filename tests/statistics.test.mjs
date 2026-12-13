import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';

const source = await readFile(new URL('../assets/monitor.js', import.meta.url), 'utf8');
const start = source.indexOf('  function localDay(');
const end = source.indexOf('  const chartDrawers', start);
assert.ok(start > 0 && end > start);
const calendar = runInNewContext(source.slice(start, end) +
  '({historyPeriod, dateKey, historyTokens, parseDates, trendBars})', {finite:Number.isFinite});
const {historyPeriod, dateKey, historyTokens, parseDates, trendBars} = calendar;
const now = +new Date(2026, 11, 13, 16, 27);
const ago = (days, hour = 0) => +new Date(2026, 11, 13 - days, hour);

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
