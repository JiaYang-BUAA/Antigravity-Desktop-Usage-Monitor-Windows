import { copyFile, mkdir, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { cachedMohanPost } from './activity.mjs';
import { readCreditBooks } from './credits.mjs';
import { packQuota, recentSamples, unpackQuota } from './history-sync.mjs';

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
    const models = Array.isArray(group.models)
      ? group.models.filter(name => typeof name === 'string' && name.length <= 160).slice(0, 128) : [];
    if (buckets.length) groups.push({ id: group.id, name: typeof group.name === 'string' ? group.name : group.id,
      buckets, ...(models.length && { models }) });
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
      previous.accountTag !== data.accountTag || previous.creditRevision !== data.creditRevision) return true;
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

const archiveName = 'quota-history-v1.json';
// Immutable histories survive polls that only change readAt. Remember their
// references, not an additional copy of the serialized/packed observations.
let lastArchive;

async function loadQuotaArchive(directory, required) {
  const path = join(directory, archiveName);
  let raw;
  try {
    raw = await readFile(path, 'utf8');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    if (required) console.warn('Quota archive missing. Retaining recent samples.');
    return { histories:{}, damaged:required };
  }
  const histories = {};
  let damaged = false;
  try {
    const file = JSON.parse(raw);
    if (file?.version !== 1 || !file.accounts || typeof file.accounts !== 'object' || Array.isArray(file.accounts))
      throw new Error('Invalid quota archive');
    for (const [key,blocks] of Object.entries(file.accounts)) {
      if (!validAccount(key)) { damaged = true; continue; }
      try { histories[key] = unpackQuota(blocks); }
      catch { damaged = true; }
    }
  } catch { damaged = true; }
  if (damaged) {
    // Never overwrite an unreadable original unless its backup succeeded.
    await copyFile(path, join(directory, `quota-history-corrupt-${Date.now()}.json`));
    console.warn('Damaged quota archive backed up. Retaining readable histories and recent samples.');
  }
  return { histories, damaged };
}

export async function loadState(directory) {
  let file;
  try {
    file = JSON.parse(await readFile(join(directory, 'monitor.json'), 'utf8'));
  } catch (error) {
    if (error instanceof SyntaxError) {
      // Preserve the original before a later successful refresh replaces it.
      await copyFile(join(directory, 'monitor.json'), join(directory, `monitor-corrupt-${Date.now()}.json`));
    } else if (error.code !== 'ENOENT') throw error;
  }
  const accountTag = validAccount(file?.accountTag) ? file.accountTag : null;
  const now = Date.now();
  const quotaAccounts = {};
  const {histories, damaged} = await loadQuotaArchive(directory, file?.quotaArchive === 1);
  let migrate = false;
  const accounts = file?.quotaAccounts ?? (accountTag ? { [accountTag]: { history: file.quotaHistory } } : {});
  for (const key of new Set([...Object.keys(accounts), ...Object.keys(histories)])) {
    if (!validAccount(key)) continue;
    const entry = accounts[key];
    const saved = entry?.history ?? (key === accountTag ? file.quotaHistory : null);
    // A rollback can append observations to the legacy series. Merge on
    // account + time, preferring its last copy for an identical cursor.
    const archived = histories[key] ?? [];
    const supplied = Array.isArray(saved) ? saved : [];
    const sorted = archived.concat(supplied).filter(point => withinRetention(point?.time, now) &&
      point.buckets && typeof point.buckets === 'object').sort((a, b) => a.time - b.time);
    const history = sorted.filter((point, i) => point.time !== sorted[i + 1]?.time).slice(-maxSamples);
    if (!damaged && !archived.length && history.length > recentSamples) migrate = true;
    const reading = cachedReading(entry?.reading, now);
    if (history.length || reading) quotaAccounts[key] = { history, reading };
    if (archived.length === history.length && archived.every((row,i) =>
      row === history[i] || isDeepStrictEqual(row,history[i]))) histories[key] = history;
  }
  lastArchive = {directory, histories, damaged};
  return {
    settings: file?.settings && typeof file.settings === 'object' && !Array.isArray(file.settings) ? file.settings : null,
    quotaAccounts, accountTag, activityPost: cachedMohanPost(file?.activityPost),
    creditBooks: readCreditBooks(file?.creditBooks),
    ...(damaged ? {quotaArchiveError:true} : {}),
    ...(migrate ? {quotaMigrationPending:true} : {}),
  };
}

async function writeJson(directory, name, value) {
  const temporary = join(directory, `${name}-${process.pid}.tmp`);
  try {
    await writeFile(temporary, JSON.stringify(value), {flush:true});
    await rename(temporary, join(directory,name));
  } catch (error) {
    await unlink(temporary).catch(() => {});
    throw error;
  }
}

export async function saveState(directory, data) {
  await mkdir(directory, { recursive: true });
  const quotaAccounts = {};
  const histories = {};
  let quotaHistory = [];
  for (const [key,{reading,history}] of Object.entries(data.quotaAccounts)) {
    if (history.length > recentSamples) histories[key] = history;
    const recent = history.slice(-recentSamples);
    if (key === data.accountTag) {
      quotaHistory = recent;
      quotaAccounts[key] = {reading};
    } else quotaAccounts[key] = {reading,history:recent};
  }
  const cached = lastArchive?.directory === directory ? lastArchive : null;
  const previous = cached?.histories ?? {};
  const keys = Object.keys(histories);
  // Store full histories before reducing the legacy file to a rollback tail.
  let changed = cached?.damaged || keys.length !== Object.keys(previous).length ||
    keys.some(key => histories[key] !== previous[key]);
  if (!changed && keys.length) {
    try { await stat(join(directory,archiveName)); }
    catch (error) {
      if (error.code !== 'ENOENT') throw error;
      changed = true;
    }
  }
  if (changed) {
    const accounts = Object.fromEntries(keys.map(key => [key,packQuota(histories[key])]));
    await writeJson(directory,archiveName,{version:1,accounts});
    lastArchive = {directory,histories};
  }
  const {settings, accountTag, activityPost} = data;
  await writeJson(directory,'monitor.json',{settings,accountTag,activityPost,quotaAccounts,quotaHistory,
    creditBooks:data.creditBooks,
    ...(keys.length ? {quotaArchive:1} : {})});
}
