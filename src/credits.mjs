// The client supplies an account balance, not a per-request charge. Keep only
// daily observations, never infer a debit across midnight or a balance rise.
const validKey = key => typeof key === 'string' && /^[a-f0-9]{64}$/.test(key);
const valid = n => Number.isSafeInteger(n) && n >= 0;
const day = at => new Date(at).setHours(0, 0, 0, 0);
const retainedSince = now => {
  const from = new Date(day(now));
  return from.setDate(from.getDate() - 30);
};

export function readCreditBooks(raw, now = Date.now()) {
  const result = {};
  const start = retainedSince(now);
  for (const [key, rows] of Object.entries(raw || {})) {
    if (!validKey(key) || !Array.isArray(rows)) continue;
    const clean = [];
    for (const row of rows.slice(-31)) {
      if (!valid(row?.first) || !valid(row.last) || row.first < start || row.last > now + 60_000 ||
          row.last < row.first || day(row.first) !== day(row.last) || !valid(row.open) || !valid(row.balance) ||
          (clean.length && day(row.first) <= day(clean.at(-1).last))) continue;
      const {first, last, open, balance, changedAt, delta} = row;
      const change = Number.isSafeInteger(delta) && valid(changedAt) && changedAt >= first && changedAt <= last
        ? {changedAt,delta} : {};
      clean.push({first,last,open,balance,uncertain:row.uncertain === true || balance > open,...change});
    }
    if (clean.length) result[key] = clean;
  }
  return result;
}

export function recordCredits(data, key, {creditBalance:balance,readAt:at,stale}, now = Date.now()) {
  if (!validKey(key) || stale || !valid(balance) || !valid(at) || at > now + 60_000 ||
      day(at) !== day(now)) return null;
  const source = data.creditBooks?.[key] ?? [];
  const previous = source.at(-1);
  if (previous && at < previous.last && previous.last <= now + 60_000) return null;
  const books = previous && day(previous.last) === day(at) && previous.last <= at
    ? data.creditBooks : readCreditBooks(data.creditBooks, now);
  const rows = books[key] ?? [];
  const before = rows.at(-1);
  const today = before && day(before.first) === day(at);
  const entry = today ? {...before,last:at,balance} : {first:at,last:at,open:balance,balance,uncertain:false};
  if (before && before.balance !== balance) {
    entry.changedAt = at;
    entry.delta = balance - before.balance;
    if (today && (entry.delta > 0 || before.last === at)) entry.uncertain = true;
  }
  const next = today ? rows.slice(0,-1) : rows.slice(-30);
  next.push(entry);
  // Unchanged polls update in-memory timestamps. Persist at first confirmation,
  // on movement, and on the normal quota save schedule.
  if (!today || before.balance !== balance || (before.first === before.last && at > before.first))
    data.creditRevision = (data.creditRevision ?? 0) + 1;
  data.creditBooks = {...books,[key]:next};
  const change = next.findLast(r => r.changedAt != null);
  const spent = r => !r.uncertain && r.last > r.first ? r.open - r.balance : null;
  return {first:entry.first, spent:spent(entry), uncertain:entry.uncertain,
    delta:change?.delta ?? null, changedAt:change?.changedAt ?? null,
    days:next.map(r => ({first:r.first, spent:spent(r), balance:r.balance, uncertain:r.uncertain}))};
}
