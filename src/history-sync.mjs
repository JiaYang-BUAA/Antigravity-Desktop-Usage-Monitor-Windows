// Samples are sorted by time. A cursor is valid only in the same account and
// connection. A new renderer, an expired cursor, or an account switch starts fresh.
export function quotaPatch(history, since, sameAccount) {
  if (!sameAccount) return {replace:true, points:history};
  if (!history.length) return since == null ? null : {replace:true, points:[]};
  if (since === history.at(-1).time) return null;
  let lo = 0;
  let hi = history.length;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (history[mid].time < since) lo = mid + 1;
    else hi = mid;
  }
  if (history[lo]?.time !== since) return {replace:true, points:history};
  return {replace:false, from:history[0].time, points:history.slice(lo + 1)};
}
