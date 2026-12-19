// Consecutive observations usually share a schema. Keep the exact numbers,
// null reset times and historical bucket order without repeating all names.
export const recentSamples = 32;

function equalKeys(left, right) {
  return left === right || (left && right && left.length === right.length &&
    left.every((name, i) => name === right[i]));
}

export function packQuota(history) {
  const blocks = [];
  let block;
  for (const point of history) {
    const ids = Object.keys(point.buckets);
    const resets = point.resets ? Object.keys(point.resets) : null;
    if (!block || !equalKeys(block.ids, ids) || !equalKeys(block.resets, resets)) {
      block = {ids, resets, rows:[]};
      blocks.push(block);
    }
    const row = [point.time];
    for (const id of ids) row.push(point.buckets[id]);
    if (resets) for (const id of resets) row.push(point.resets[id]);
    block.rows.push(row);
  }
  return blocks;
}

export function unpackQuota(blocks) {
  const validNames = names => Array.isArray(names) && names.length === new Set(names).size &&
    names.every(name => typeof name === 'string' && /^[\w.:-]{1,100}$/.test(name));
  const history = [];
  if (!Array.isArray(blocks)) throw new Error('Invalid quota archive');
  for (const {ids, resets, rows} of blocks) {
    if (!validNames(ids) || (resets !== null && !validNames(resets)) || !Array.isArray(rows))
      throw new Error('Invalid quota columns');
    const width = 1 + ids.length + (resets?.length ?? 0);
    for (const row of rows) {
      if (!Array.isArray(row) || row.length !== width || !Number.isFinite(row[0]) ||
          !ids.every((_, i) => Number.isFinite(row[i+1])) ||
          resets?.some((_, i) => row[i+1+ids.length] !== null && !Number.isFinite(row[i+1+ids.length])))
        throw new Error('Invalid quota row');
      const point = {time:row[0], buckets:Object.fromEntries(ids.map((id,i) => [id,row[i+1]]))};
      if (resets) point.resets = Object.fromEntries(resets.map((id,i) => [id,row[i+1+ids.length]]));
      history.push(point);
    }
  }
  return history;
}

function replaceQuota(history) {
  return history.length > recentSamples ? {replace:true, blocks:packQuota(history)} : {replace:true, points:history};
}

// Samples are sorted by time. A cursor is valid only in the same account and
// connection. A new renderer, an expired cursor, or an account switch starts fresh.
export function quotaPatch(history, since, sameAccount) {
  if (!sameAccount) return replaceQuota(history);
  if (!history.length) return since == null ? null : {replace:true, points:[]};
  if (since === history.at(-1).time) return null;
  let lo = 0;
  let hi = history.length;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (history[mid].time < since) lo = mid + 1;
    else hi = mid;
  }
  if (history[lo]?.time !== since) return replaceQuota(history);
  return {replace:false, from:history[0].time, points:history.slice(lo + 1)};
}

// A renderer must acknowledge the exact base revision. A changed hour can
// shrink or disappear after a live log is rewritten. Never assume append only.
export function hourPatch(previous, acknowledged, view) {
  if (!previous || previous.key !== acknowledged)
    return {key:view.key, replace:true, rows:view.history};
  if (previous.key === view.key) return null;
  const old = new Map(previous.history.map(row => [row.time, row]));
  const rows = [];
  for (const row of view.history) {
    const before = old.get(row.time);
    if (!before || before.total !== row.total || before.input !== row.input ||
        before.cache !== row.cache || before.output !== row.output) rows.push(row);
    old.delete(row.time);
  }
  return {key:view.key, base:previous.key, rows, removed:[...old.keys()]};
}

// Keep model and conversation details out of closed windows. For an open
// range most rows are stable, including when the newest hour changes.
export function breakdownPatch(previous, acknowledged, next) {
  if (!previous || previous.key !== acknowledged || previous.start !== next.start || previous.end !== next.end)
    return {replace:true,...next};
  if (previous.key === next.key) return null;
  const delta = (before, after) => {
    let first = 0, tail = 0;
    const max = Math.min(before.length,after.length);
    const equal = (a,b) => a === b || JSON.stringify(a) === JSON.stringify(b);
    while (first < max && equal(before[first],after[first])) first++;
    while (first + tail < max && equal(before.at(-1-tail),after.at(-1-tail))) tail++;
    return {first,tail,add:after.slice(first,after.length-tail)};
  };
  return {key:next.key,base:previous.key,start:next.start,end:next.end,
    rows:delta(previous.rows,next.rows),hours:delta(previous.hours,next.hours)};
}

// At most one inspection and one pending refresh per window. A slow renderer
// cannot delay refreshes of any other window. Intermediate requests coalesce.
export class WindowRefresh {
  #entries = new Map();
  #run;
  constructor(run) { this.#run = run; }

  schedule(target) {
    let entry = this.#entries.get(target.id);
    if (entry) {
      entry.latest = target;
      return entry.task;
    }
    entry = {latest:target};
    this.#entries.set(target.id,entry);
    entry.task = (async () => {
      try {
        while (entry.latest) {
          const current = entry.latest;
          entry.latest = null;
          await this.#run(current);
        }
      } finally {
        this.#entries.delete(target.id);
      }
    })();
    return entry.task;
  }

  retain(ids) {
    for (const [id,entry] of this.#entries) if (!ids.has(id)) entry.latest = null;
  }

  async stop() {
    this.retain(new Set());
    await Promise.allSettled([...this.#entries.values()].map(entry => entry.task));
  }
}
