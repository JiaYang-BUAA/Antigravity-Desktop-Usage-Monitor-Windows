import { mkdir, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const HOUR = 3600000;
const fields = ['total','input','cache','output'];
const valid = n => Number.isSafeInteger(n) && n >= 0;
const dateKey = time => {
  const date = new Date(time);
  return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86400000;
};
const hourStart = now => {
  const date = new Date(now);
  return now - (date.getMinutes() * 60000 + date.getSeconds() * 1000 + date.getMilliseconds());
};

// The public archive contains only local hourly counts. No event identities,
// conversation references, text, model names, or account details are retained.
function sanitize(row) {
  if (!valid(row?.time) || row.time > 8640000000000000 || !valid(row.total) ||
      fields.some(key => row[key] != null && !valid(row[key]))) throw new Error('Invalid hour');
  return {time:row.time,total:row.total,input:row.input ?? null,cache:row.cache ?? null,output:row.output ?? null};
}

export function usageSummary(rows, now) {
  const todayKey = dateKey(now);
  const days = new Set();
  let today = null, week = null, all = null;
  for (const {time,total} of rows) {
    if (time > now || !valid(total)) continue;
    const day = dateKey(time);
    if (total > 0) days.add(day);
    if (day === todayKey) today = (today ?? 0) + total;
    if (day >= todayKey - 6) week = (week ?? 0) + total;
    all = (all ?? 0) + total;
  }
  if (all !== null && !valid(all)) throw new Error('Invalid total');
  let previous, run = 0, longestStreak = 0;
  for (const day of [...days].sort((a,b) => a-b)) {
    run = day === previous + 1 ? run + 1 : 1;
    previous = day;
    longestStreak = Math.max(longestStreak,run);
  }
  const currentStreak = previous >= todayKey - 1 ? run : 0;
  return {today,week,all,currentStreak:all === null ? null : currentStreak,
    longestStreak:all === null ? null : longestStreak};
}

export class UsageArchive {
  #directory;
  #file;
  #saved = new Map();
  #blocked = false;
  #dirty = false;
  #retryAt = 0;
  #key;
  #view;
  error = false;
  constructor(directory) {
    this.#directory = directory;
    this.#file = join(directory,'token-hours.json');
  }

  async load() {
    try {
      if ((await stat(this.#file)).size > 32*1024*1024) throw new Error('Invalid size');
      const data = JSON.parse(await readFile(this.#file,'utf8'));
      if (data?.version !== 1 || !Array.isArray(data.hours)) throw new Error('Invalid archive');
      const hours = new Map();
      for (const raw of data.hours) {
        const row = sanitize(raw);
        if (hours.has(row.time)) throw new Error('Duplicate hour');
        hours.set(row.time,row);
      }
      let sum = 0;
      for (const b of hours.values()) sum += b.total;
      if (!valid(sum)) throw new Error('Invalid total');
      this.#saved = hours;
    } catch (e) {
      if (e.code !== 'ENOENT') this.#blocked = this.error = true;
    }
    return this;
  }

  view(store, now = Date.now()) {
    const start = hourStart(now);
    const key = store.revision + '/' + start + '/' + new Date(now).getTimezoneOffset();
    if (key === this.#key) return this.#view;
    const merged = new Map(this.#saved);
    let timed = 0;
    for (const raw of store.allHours()) {
      if (raw.time > now) continue;
      const old = merged.get(raw.time);
      if (raw.total == null) {
        if (!old) merged.set(raw.time,raw);
        continue;
      }
      const row = sanitize(raw);
      timed += row.total;
      // Once closed, keep the larger complete observation if the app has
      // discarded some logs. A delayed larger count replaces the entire hour.
      if (old && (old.total > row.total || fields.every(k => old[k] === row[k]))) continue;
      merged.set(row.time,row);
      if (row.time + HOUR <= now && !this.#blocked) {
        this.#saved.set(row.time,row);
        this.#dirty = true;
      }
    }
    const rows = [...merged.values()].filter(b => b.time <= now).sort((a,b) => a.time-b.time);
    const totals = usageSummary(rows,now);
    // No chart arrays on a collapsed monitor. Expanded windows share a
    // single pair of arrays for the current revision.
    let history, stats;
    this.#view = {key,totals,timed,
      get history() {
        return history ??= rows.filter(b => b.total != null).map(({time,total}) => ({time,total}));
      },
      get stats() {
        const first = dateKey(now)-6;
        return stats ??= rows.filter(b => dateKey(b.time) >= first);
      },
    };
    this.#key = key;
    return this.#view;
  }

  async flush(now = Date.now(), force = false) {
    if (this.#blocked || !this.#dirty || (!force && now < this.#retryAt)) return;
    const temp = this.#file + '.' + process.pid + '.tmp';
    this.#dirty = false;
    try {
      const hours = [...this.#saved.values()].sort((a,b) => a.time-b.time);
      const json = JSON.stringify({version:1,hours});
      if (Buffer.byteLength(json) > 32*1024*1024) throw new Error('Archive capacity');
      await mkdir(this.#directory,{recursive:true});
      await writeFile(temp,json,{flush:true});
      await rename(temp,this.#file);
      this.error = false;
      this.#retryAt = 0;
    } catch {
      this.#dirty = this.error = true;
      this.#retryAt = now + 30000;
      await unlink(temp).catch(() => {});
    }
  }
}
