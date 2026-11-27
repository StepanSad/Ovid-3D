import { describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';
import { EventEmitter } from 'node:events';

// public/updater.js is a plain CommonJS module: the Electron main process loads it with require().
const nodeRequire = createRequire(import.meta.url);
const { createUpdateService, describeError, STATUS, FIRST_CHECK_DELAY_MS, CHECK_INTERVAL_MS } = nodeRequire('../../public/updater.js') as {
  createUpdateService: (deps: any) => {
    getState: () => any;
    check: () => Promise<any>;
    download: () => Promise<any>;
    install: () => boolean;
    startAutoCheck: (options?: { firstDelayMs?: number; intervalMs?: number }) => void;
    stop: () => void;
  };
  describeError: (err: unknown) => string;
  STATUS: Record<string, string>;
  FIRST_CHECK_DELAY_MS: number;
  CHECK_INTERVAL_MS: number;
};

/** electron-updater у мініатюрі: ті самі події, що й справжній autoUpdater. */
function fakeAutoUpdater() {
  const emitter = new EventEmitter() as EventEmitter & Record<string, any>;
  emitter.checkForUpdates = vi.fn(async () => {
    emitter.emit('checking-for-update');
    emitter.emit('update-available', { version: '1.2.0' });
    return { updateInfo: { version: '1.2.0' } };
  });
  emitter.downloadUpdate = vi.fn(async () => {
    emitter.emit('download-progress', { percent: 12.4 });
    emitter.emit('download-progress', { percent: 87.6 });
    emitter.emit('update-downloaded', { version: '1.2.0' });
    return ['installer.exe'];
  });
  emitter.quitAndInstall = vi.fn();
  return emitter;
}

/** Розклад таймерів, яким керує тест: нічого не чекаємо насправді. */
function fakeTimers() {
  const timeouts: { fn: () => void; ms: number; cleared: boolean }[] = [];
  const intervals: { fn: () => void; ms: number; cleared: boolean }[] = [];
  return {
    timeouts,
    intervals,
    timers: {
      setTimeout: (fn: () => void, ms: number) => {
        const t = { fn, ms, cleared: false };
        timeouts.push(t);
        return t;
      },
      clearTimeout: (t: { cleared: boolean }) => {
        t.cleared = true;
      },
      setInterval: (fn: () => void, ms: number) => {
        const t = { fn, ms, cleared: false };
        intervals.push(t);
        return t;
      },
      clearInterval: (t: { cleared: boolean }) => {
        t.cleared = true;
      },
    },
  };
}

function setup(overrides: Record<string, unknown> = {}) {
  const autoUpdater = fakeAutoUpdater();
  const send = vi.fn();
  let clock = 1_700_000_000_000;
  const scheduler = fakeTimers();
  const service = createUpdateService({
    autoUpdater,
    enabled: true,
    send,
    now: () => (clock += 1000),
    timers: scheduler.timers,
    ...overrides,
  });
  const statuses = () => send.mock.calls.map((call) => call[0].status);
  return { autoUpdater, send, service, scheduler, statuses };
}

describe('update service: when there is nothing to update', () => {
  it('stays disabled outside the packaged app and never touches the updater', async () => {
    const { autoUpdater, send, service, scheduler } = setup({ enabled: false });
    expect(service.getState()).toEqual({ status: 'disabled', version: null, progress: null, error: null, checkedAt: null });
    await service.check();
    await service.download();
    expect(service.install()).toBe(false);
    service.startAutoCheck();
    expect(autoUpdater.checkForUpdates).not.toHaveBeenCalled();
    expect(autoUpdater.downloadUpdate).not.toHaveBeenCalled();
    expect(autoUpdater.quitAndInstall).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
    expect(scheduler.timeouts).toHaveLength(0);
    expect(autoUpdater.listenerCount('error')).toBe(0);
  });

  it('is disabled too when electron-updater could not be loaded', () => {
    const { service } = setup({ autoUpdater: null });
    expect(service.getState().status).toBe('disabled');
  });
});

describe('update service: checking', () => {
  it('lets the user decide: nothing is downloaded by itself, a downloaded update installs on a normal exit', () => {
    const { autoUpdater } = setup();
    expect(autoUpdater.autoDownload).toBe(false);
    expect(autoUpdater.autoInstallOnAppQuit).toBe(true);
    expect(autoUpdater.allowDowngrade).toBe(false);
  });

  it('goes idle → checking → available and remembers the version and the time', async () => {
    const { service, send, statuses } = setup();
    expect(service.getState().status).toBe('idle');
    const state = await service.check();
    expect(statuses()).toEqual(['checking', 'available']);
    expect(state).toMatchObject({ status: 'available', version: '1.2.0', progress: null, error: null });
    expect(typeof state.checkedAt).toBe('number');
    expect(send.mock.calls.at(-1)?.[0]).toEqual(state);
  });

  it('reports “up to date” when there is nothing newer', async () => {
    const { autoUpdater, service, statuses } = setup();
    autoUpdater.checkForUpdates.mockImplementation(async () => {
      autoUpdater.emit('checking-for-update');
      autoUpdater.emit('update-not-available', { version: '1.0.0' });
      return null;
    });
    const state = await service.check();
    expect(statuses()).toEqual(['checking', 'not-available']);
    expect(state).toMatchObject({ status: 'not-available', version: null });
    expect(state.checkedAt).not.toBeNull();
  });

  it('does not start a second check while one is running', async () => {
    const { autoUpdater, service } = setup();
    let finish: () => void = () => {};
    autoUpdater.checkForUpdates.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          autoUpdater.emit('checking-for-update');
          finish = resolve;
        })
    );
    const first = service.check();
    const second = await service.check();
    expect(second.status).toBe('checking');
    expect(autoUpdater.checkForUpdates).toHaveBeenCalledTimes(1);
    autoUpdater.emit('update-not-available', {});
    finish();
    await first;
  });

  it('returns to idle when the updater stays silent (for example an inactive updater returns null)', async () => {
    const { autoUpdater, service } = setup();
    autoUpdater.checkForUpdates.mockImplementation(async () => {
      autoUpdater.emit('checking-for-update');
      return null;
    });
    expect((await service.check()).status).toBe('idle');
  });
});

describe('update service: errors', () => {
  it('shows only the first line of a long error, cut to 200 characters', async () => {
    const { autoUpdater, service } = setup();
    const long = 'Cannot find latest.yml in the latest release artifacts ' + 'x'.repeat(400);
    autoUpdater.checkForUpdates.mockImplementation(async () => {
      autoUpdater.emit('checking-for-update');
      const error = new Error(`${long}\n<html>404</html>\nheaders…`);
      autoUpdater.emit('error', error);
      throw error;
    });
    const state = await service.check();
    expect(state.status).toBe('error');
    expect(state.error).toHaveLength(200);
    expect(state.error.startsWith('Cannot find latest.yml')).toBe(true);
    expect(state.error).not.toContain('\n');
  });

  it('turns a rejection without an error event into an error state, and a later check can recover', async () => {
    const { autoUpdater, service, statuses } = setup();
    autoUpdater.checkForUpdates.mockRejectedValueOnce(new Error('net::ERR_INTERNET_DISCONNECTED'));
    const failed = await service.check();
    expect(failed).toMatchObject({ status: 'error', error: 'net::ERR_INTERNET_DISCONNECTED' });
    const recovered = await service.check();
    expect(recovered.status).toBe('available');
    expect(statuses()).toEqual(['error', 'checking', 'available']);
  });

  it('describeError copes with errors, strings and nothing at all', () => {
    expect(describeError(new Error('first\nsecond'))).toBe('first');
    expect(describeError('plain text')).toBe('plain text');
    expect(describeError(undefined)).toBe('Unknown error');
    expect(describeError(new Error('   \n  '))).toBe('Unknown error');
    expect(describeError({ message: 'x'.repeat(300) })).toHaveLength(200);
  });
});

describe('update service: download and install', () => {
  it('downloads only a version that was found, with rounded progress, and ends “downloaded”', async () => {
    const { autoUpdater, service, statuses } = setup();
    expect((await service.download()).status).toBe('idle');
    expect(autoUpdater.downloadUpdate).not.toHaveBeenCalled();

    await service.check();
    const state = await service.download();
    expect(autoUpdater.downloadUpdate).toHaveBeenCalledTimes(1);
    expect(statuses()).toEqual(['checking', 'available', 'downloading', 'downloading', 'downloading', 'downloaded']);
    expect(state).toMatchObject({ status: 'downloaded', version: '1.2.0', progress: 100, error: null });
  });

  it('clamps nonsense progress values', async () => {
    const { autoUpdater, service, send } = setup();
    await service.check();
    autoUpdater.downloadUpdate.mockImplementation(async () => {
      autoUpdater.emit('download-progress', { percent: 150 });
      autoUpdater.emit('download-progress', { percent: -3 });
      autoUpdater.emit('download-progress', { percent: NaN });
      autoUpdater.emit('update-downloaded', { version: '1.2.0' });
    });
    await service.download();
    const progresses = send.mock.calls.map((call) => call[0].progress).filter((p) => p !== null);
    expect(progresses).toEqual([0, 100, 0, 0, 100]);
  });

  it('a failed download becomes an error, and the user can look for the update again', async () => {
    const { autoUpdater, service } = setup();
    await service.check();
    autoUpdater.downloadUpdate.mockRejectedValueOnce(new Error('ECONNRESET'));
    expect(await service.download()).toMatchObject({ status: 'error', error: 'ECONNRESET', progress: null });
    expect((await service.check()).status).toBe('available');
    expect((await service.download()).status).toBe('downloaded');
  });

  it('does not re-check while downloading or after the update has been downloaded', async () => {
    const { autoUpdater, service } = setup();
    await service.check();
    await service.download();
    autoUpdater.checkForUpdates.mockClear();
    expect((await service.check()).status).toBe('downloaded');
    expect(autoUpdater.checkForUpdates).not.toHaveBeenCalled();
  });

  it('installs only a downloaded update: quits, installs silently and starts the app again', async () => {
    const { autoUpdater, service } = setup();
    expect(service.install()).toBe(false);
    await service.check();
    expect(service.install()).toBe(false);
    await service.download();
    expect(service.install()).toBe(true);
    expect(autoUpdater.quitAndInstall).toHaveBeenCalledTimes(1);
    expect(autoUpdater.quitAndInstall).toHaveBeenCalledWith(true, true);
  });
});

describe('update service: automatic checks', () => {
  it('checks once after the start-up delay and then on a fixed interval, until stopped', async () => {
    const { autoUpdater, service, scheduler } = setup();
    service.startAutoCheck();
    expect(scheduler.timeouts).toHaveLength(1);
    expect(scheduler.timeouts[0].ms).toBe(FIRST_CHECK_DELAY_MS);
    expect(autoUpdater.checkForUpdates).not.toHaveBeenCalled();

    scheduler.timeouts[0].fn();
    expect(autoUpdater.checkForUpdates).toHaveBeenCalledTimes(1);
    expect(scheduler.intervals).toHaveLength(1);
    expect(scheduler.intervals[0].ms).toBe(CHECK_INTERVAL_MS);

    autoUpdater.checkForUpdates.mockClear();
    autoUpdater.checkForUpdates.mockRejectedValue(new Error('offline'));
    scheduler.intervals[0].fn();
    await Promise.resolve();
    expect(autoUpdater.checkForUpdates).toHaveBeenCalledTimes(1);

    service.stop();
    expect(scheduler.intervals[0].cleared).toBe(true);
  });

  it('stopping before the first check cancels it, and the schedule can be started again afterwards', () => {
    const { service, scheduler } = setup();
    service.startAutoCheck();
    service.stop();
    expect(scheduler.timeouts[0].cleared).toBe(true);
    service.startAutoCheck();
    expect(scheduler.timeouts).toHaveLength(2);
    expect(scheduler.timeouts[1].cleared).toBe(false);
  });

  it('can be started only once and uses the given delays', () => {
    const { service, scheduler } = setup();
    service.startAutoCheck({ firstDelayMs: 5, intervalMs: 10 });
    service.startAutoCheck({ firstDelayMs: 99, intervalMs: 99 });
    expect(scheduler.timeouts).toHaveLength(1);
    expect(scheduler.timeouts[0].ms).toBe(5);
    scheduler.timeouts[0].fn();
    expect(scheduler.intervals[0].ms).toBe(10);
  });

  it('hands out copies of its state, so callers cannot change it', async () => {
    const { service } = setup();
    await service.check();
    const copy = service.getState();
    copy.status = 'error';
    copy.version = 'hacked';
    expect(service.getState()).toMatchObject({ status: 'available', version: '1.2.0' });
    expect(STATUS.AVAILABLE).toBe('available');
  });
});
