import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { cachedMohanPost } from './activity.mjs';

const retentionMs = 31 * 24 * 60 * 60 * 1000;
const intervalMs = 5 * 60 * 1000;
const validAccount = value => typeof value === 'string' && /^[a-f\d]{64}$/.test(value);
const withinRetention = (time, now) => Number.isFinite(time) && time >= now - retentionMs && time <= now + 60_000;

export function addQuotaSample(samples, quota, now = Date.now()) {
  const time = quota.readAt;
  if (!Number.isFinite(time) || time > now + 60_000 || quota.stale) return samples;
  const values = {};
  const resets = {};
  for (const group of quota.groups) {
    for (const bucket of group.buckets) {
      if (!/^[\w.-]{1,100}$/.test(bucket.id) || !Number.isFinite(bucket.remaining)) continue;
      Object.defineProperty(values, bucket.id, { value: bucket.remaining, enumerable: true });
      Object.defineProperty(resets, bucket.id, { value: bucket.resetAt ?? null, enumerable: true });
    }
  }
  if (!Object.keys(values).length) return samples;

  const last = samples.at(-1);
  if (last && time <= last.time) return samples;
  if (last && time - last.time < intervalMs &&
      JSON.stringify(last.buckets) === JSON.stringify(values) &&
      JSON.stringify(last.resets) === JSON.stringify(resets)) return samples;
  return [...samples.filter(point => point.time >= now - retentionMs), { time, buckets: values, resets }].slice(-10_000);
}

// Only persist quota window metadata; the account key is already a local fingerprint.
function cachedReading(quota, now) {
  if (!withinRetention(quota?.readAt, now) || quota.stale || !Array.isArray(quota.groups)) return null;
  const groups = [];
  for (const group of quota.groups) {
    if (typeof group?.id !== 'string' || !Array.isArray(group.buckets)) continue;
    const buckets = [];
    for (const bucket of group.buckets) {
      if (typeof bucket?.id !== 'string' || !Number.isFinite(bucket.remaining) ||
          bucket.remaining < 0 || bucket.remaining > 1 || bucket.disabled) continue;
      buckets.push({
        id: bucket.id, name: typeof bucket.name === 'string' ? bucket.name : bucket.id,
        windowHours: Number.isFinite(bucket.windowHours) ? bucket.windowHours : null,
        remaining: bucket.remaining, resetAt: Number.isFinite(bucket.resetAt) ? bucket.resetAt : null,
      });
    }
    if (buckets.length) groups.push({ id: group.id, name: typeof group.name === 'string' ? group.name : group.id, buckets });
  }
  return groups.length ? { readAt: quota.readAt, groups } : null;
}

export function recordAccountQuota(data, accountKey, quota, now = Date.now()) {
  if (!validAccount(accountKey)) return [];
  const reading = cachedReading(quota, now);
  const entry = data.quotaAccounts[accountKey];
  const previous = entry?.history ?? [];
  if (!reading || (entry?.reading && reading.readAt < entry.reading.readAt)) return previous;
  const history = addQuotaSample(previous, quota, now);
  data.accountTag = accountKey;
  data.quotaAccounts = { ...data.quotaAccounts, [accountKey]: { reading, history } };
  for (const [key, cached] of Object.entries(data.quotaAccounts)) {
    if (!withinRetention(cached.reading?.readAt ?? cached.history.at(-1)?.time, now)) delete data.quotaAccounts[key];
  }
  return history;
}

export function fallbackQuota(data, accountKey, error, now = Date.now()) {
  const known = validAccount(accountKey);
  const key = known ? accountKey : data.accountTag;
  const cached = data.quotaAccounts[key]?.reading;
  const result = { groups: [], readAt: null, stale: true, error };
  if (!withinRetention(cached?.readAt, now)) return result;
  return known ? { ...result, ...cached } : { ...result, previousReading: cached };
}

export async function loadState(directory) {
  try {
    const file = JSON.parse(await readFile(join(directory, 'monitor.json'), 'utf8'));
    const accountTag = validAccount(file?.accountTag) ? file.accountTag : null;
    const now = Date.now();
    const quotaAccounts = {};
    const accounts = file?.quotaAccounts ?? (accountTag ? { [accountTag]: { history: file.quotaHistory } } : {});
    for (const [key, entry] of Object.entries(accounts)) {
      if (!validAccount(key) || !entry) continue;
      const saved = entry.history ?? (key === accountTag ? file.quotaHistory : null);
      const supplied = Array.isArray(saved) ? saved.slice(-10_000) : [];
      const history = supplied.filter(point => withinRetention(point?.time, now) &&
        point.buckets && typeof point.buckets === 'object').sort((a, b) => a.time - b.time);
      const reading = cachedReading(entry.reading, now);
      if (history.length || reading) quotaAccounts[key] = { history, reading };
    }
    return {
      settings: file?.settings && typeof file.settings === 'object' && !Array.isArray(file.settings) ? file.settings : null,
      quotaAccounts, accountTag, activityPost: cachedMohanPost(file?.activityPost),
    };
  } catch (error) {
    if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error;
    return { settings: null, quotaAccounts: {}, accountTag: null, activityPost: null };
  }
}

export async function saveState(directory, data) {
  await mkdir(directory, { recursive: true });
  const temporary = join(directory, `monitor-${process.pid}.tmp`);
  // Keep the active history in its original disk location for earlier launchers
  // and local tools. Inactive accounts carry their own series in quotaAccounts.
  const quotaAccounts = { ...data.quotaAccounts };
  const active = quotaAccounts[data.accountTag];
  if (active) quotaAccounts[data.accountTag] = { reading: active.reading };
  const stored = { ...data, quotaAccounts, quotaHistory: active?.history ?? [] };
  await writeFile(temporary, JSON.stringify(stored), 'utf8');
  await rename(temporary, join(directory, 'monitor.json'));
}
