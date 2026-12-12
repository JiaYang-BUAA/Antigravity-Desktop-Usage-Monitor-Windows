import { copyFile, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { cachedMohanPost } from './activity.mjs';

const retentionMs = 31 * 24 * 60 * 60 * 1000;
const intervalMs = 5 * 60 * 1000;
const maxSamples = 10_000;
const validAccount = value => typeof value === 'string' && /^[a-f\d]{64}$/.test(value);
const withinRetention = (time, now) => Number.isFinite(time) && time >= now - retentionMs && time <= now + 60_000;

// Samples are sorted. Keep the existing array when both ends are still valid,
// so unchanged checks don't copy thousands of rows or trigger a disk write.
function retainedSamples(samples, now) {
  let start = 0;
  let end = samples.length;
  while (start < end && samples[start].time < now - retentionMs) start++;
  while (end > start && samples[end - 1].time > now + 60_000) end--;
  return start !== 0 || end !== samples.length ? samples.slice(start, end) : samples;
}

export function addQuotaSample(samples, quota, now = Date.now()) {
  const time = quota.readAt;
  if (!withinRetention(time, now) || quota.stale) return samples;
  const values = {};
  const resets = {};
  for (const group of quota.groups) {
    for (const bucket of group.buckets) {
      if (!/^[\w.:-]{1,100}$/.test(bucket.id) || !Number.isFinite(bucket.remaining) || bucket.disabled) continue;
      Object.defineProperty(values, bucket.id, { value: bucket.remaining, enumerable: true });
      Object.defineProperty(resets, bucket.id, { value: bucket.resetAt ?? null, enumerable: true });
    }
  }
  if (!Object.keys(values).length) return samples;

  const retained = retainedSamples(samples, now);
  const last = retained.at(-1);
  if (last && time <= last.time) return retained;
  if (last && time - last.time < intervalMs &&
      isDeepStrictEqual(last.buckets, values) && isDeepStrictEqual(last.resets, resets)) return retained;
  const history = retained.slice(1 - maxSamples);
  history.push({ time, buckets: values, resets });
  return history;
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
  if (!reading) return previous;
  const lastRead = entry?.reading?.readAt;
  if (reading.readAt < lastRead && withinRetention(lastRead, now)) return previous;
  const history = addQuotaSample(previous, reading, now);
  data.accountTag = accountKey;
  data.quotaAccounts = { ...data.quotaAccounts, [accountKey]: { reading, history } };
  for (const [key, cached] of Object.entries(data.quotaAccounts)) {
    if (key === accountKey) continue;
    const retained = retainedSamples(cached.history, now);
    const recent = withinRetention(cached.reading?.readAt, now) ? cached.reading : null;
    if (!recent && !retained.length) delete data.quotaAccounts[key];
    else if (retained !== cached.history || recent !== cached.reading) {
      data.quotaAccounts[key] = { reading: recent, history: retained };
    }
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

// Keep the freshest timestamp in memory, but only rewrite the history when a
// sample, account, setting or post changes. A clean shutdown flushes the rest.
export function needsStateSave(previous, data) {
  if (previous.settings !== data.settings || previous.activityPost !== data.activityPost ||
      previous.accountTag !== data.accountTag) return true;
  if (previous.quotaAccounts === data.quotaAccounts) return false;
  const accounts = Object.keys(data.quotaAccounts);
  if (accounts.length !== Object.keys(previous.quotaAccounts).length) return true;
  return accounts.some(key => {
    const before = previous.quotaAccounts[key];
    const after = data.quotaAccounts[key];
    return !before || before.history !== after.history ||
      (before.reading !== after.reading &&
        JSON.stringify(before.reading?.groups) !== JSON.stringify(after.reading?.groups));
  });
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
      const supplied = Array.isArray(saved) ? saved : [];
      const sorted = supplied.filter(point => withinRetention(point?.time, now) &&
        point.buckets && typeof point.buckets === 'object').sort((a, b) => a.time - b.time);
      // A timestamp is also the renderer's cursor. Keep the last copy of each.
      const history = sorted.filter((point, i) => point.time !== sorted[i + 1]?.time).slice(-maxSamples);
      const reading = cachedReading(entry.reading, now);
      if (history.length || reading) quotaAccounts[key] = { history, reading };
    }
    return {
      settings: file?.settings && typeof file.settings === 'object' && !Array.isArray(file.settings) ? file.settings : null,
      quotaAccounts, accountTag, activityPost: cachedMohanPost(file?.activityPost),
    };
  } catch (error) {
    if (error instanceof SyntaxError) {
      // Preserve the original before a later successful refresh replaces it.
      await copyFile(join(directory, 'monitor.json'), join(directory, `monitor-corrupt-${Date.now()}.json`));
    } else if (error.code !== 'ENOENT') throw error;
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
