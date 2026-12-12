const minute = 60_000;

export async function checkForUpdate(runUpdater, previous) {
  try {
    const { stdout } = await runUpdater();
    const result = JSON.parse(stdout.trim());
    const nextCheckAt = Date.now() + 60 * minute;
    if (result.status === 'rate-limited' && Number.isSafeInteger(result.nextCheckAt)) {
      const retryAt = Math.max(Date.now() + minute, result.nextCheckAt);
      if (previous?.status === 'ready') return { ...previous, nextCheckAt: retryAt };
      return { status: 'rate-limited', nextCheckAt: retryAt };
    }
    if (result.status === 'current') return { status: 'current', nextCheckAt };
    if (result.status === 'ready' && /^\d+\.\d+\.\d+$/.test(result.version)) {
      return { status: 'ready', version: result.version, nextCheckAt };
    }
    throw new Error('Unexpected updater response');
  } catch {
    const retryMinutes = previous?.retryMinutes ? Math.min(previous.retryMinutes * 2, 60) : 1;
    const status = previous?.status === 'ready'
      ? { status: 'ready', version: previous.version }
      : { status: 'unavailable' };
    return { ...status, retryMinutes, nextCheckAt: Date.now() + retryMinutes * minute };
  }
}
