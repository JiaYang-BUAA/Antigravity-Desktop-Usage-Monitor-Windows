import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const retentionMs = 31 * 24 * 60 * 60 * 1000;
const intervalMs = 5 * 60 * 1000;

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

export async function loadState(directory) {
  try {
    const file = JSON.parse(await readFile(join(directory, 'monitor.json'), 'utf8'));
    const supplied = Array.isArray(file.quotaHistory) ? file.quotaHistory.slice(-10_000) : [];
    return {
      settings: file.settings && typeof file.settings === 'object' && !Array.isArray(file.settings) ? file.settings : null,
      quotaHistory: supplied.filter(point => Number.isFinite(point?.time) && point.time >= Date.now() - retentionMs &&
        point.buckets && typeof point.buckets === 'object').sort((a, b) => a.time - b.time),
      accountTag: typeof file.accountTag === 'string' ? file.accountTag : null,
    };
  } catch (error) {
    if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error;
    return { settings: null, quotaHistory: [], accountTag: null };
  }
}

export async function saveState(directory, data) {
  await mkdir(directory, { recursive: true });
  const temporary = join(directory, `monitor-${process.pid}.tmp`);
  await writeFile(temporary, JSON.stringify(data), 'utf8');
  await rename(temporary, join(directory, 'monitor.json'));
}
