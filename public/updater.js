'use strict';

/**
 * Автооновлення: тонка надбудова над electron-updater. Про Electron вона нічого не знає: усе потрібне
 * (autoUpdater, чи це зібрана програма, куди слати стан) приходить ззовні, тож логіку перевіряють юніт-тести.
 *
 * Політика: перевіряти самі (через 20 с після старту й далі раз на 6 годин), але нічого не завантажувати без
 * відома користувача. Завантаження й перезапуск запускають кнопки на сторінці «Про програму».
 */

const FIRST_CHECK_DELAY_MS = 20 * 1000;
const CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;

const STATUS = {
  DISABLED: 'disabled', // dev-запуск або немає electron-updater: оновлень немає
  IDLE: 'idle', // ще не перевіряли
  CHECKING: 'checking',
  AVAILABLE: 'available', // знайдено нову версію, ще не завантажена
  NOT_AVAILABLE: 'not-available', // встановлена найновіша
  DOWNLOADING: 'downloading',
  DOWNLOADED: 'downloaded', // готово до встановлення
  ERROR: 'error',
};

function initialState(enabled) {
  return {
    status: enabled ? STATUS.IDLE : STATUS.DISABLED,
    version: null, // версія, що чекає на оновлення (для available / downloading / downloaded)
    progress: null, // 0..100 під час завантаження
    error: null, // короткий текст останньої помилки
    checkedAt: null, // мс від епохи: коли востаннє отримали відповідь про оновлення
  };
}

/** Помилки electron-updater бувають довгими (заголовки HTTP, HTML): лишаємо перший непорожній рядок до 200 знаків. */
function describeError(err) {
  const text = err && err.message ? String(err.message) : String(err || '');
  const line = text.split(/\r?\n/).find((l) => l.trim());
  return (line ? line.trim() : 'Unknown error').slice(0, 200);
}

function clampPercent(value) {
  const n = Math.round(Number(value));
  if (!Number.isFinite(n)) return 0;
  return Math.min(100, Math.max(0, n));
}

/**
 * @param {object} deps
 * @param {object|null} deps.autoUpdater  electron-updater autoUpdater (EventEmitter з checkForUpdates, downloadUpdate, quitAndInstall)
 * @param {boolean} deps.enabled          true лише у зібраній програмі, де є електрон-апдейтер
 * @param {(state: object) => void} deps.send  отримує повний стан після кожної зміни (головний процес шле його у вікно)
 * @param {() => number} [deps.now]
 * @param {object} [deps.timers]          setTimeout/clearTimeout/setInterval/clearInterval (у тестах підміняються)
 * @param {(...args: any[]) => void} [deps.log]
 */
function createUpdateService({
  autoUpdater,
  enabled,
  send,
  now = Date.now,
  timers = { setTimeout, clearTimeout, setInterval, clearInterval },
  log = () => {},
}) {
  const active = Boolean(enabled && autoUpdater);
  let state = initialState(active);
  let firstTimer = null;
  let intervalTimer = null;
  let started = false;

  function update(patch) {
    state = { ...state, ...patch };
    send({ ...state });
  }

  function getState() {
    return { ...state };
  }

  if (active) {
    // Самі нічого не качаємо; вже завантажене оновлення ставиться під час звичайного виходу з програми.
    autoUpdater.autoDownload = false;
    autoUpdater.autoInstallOnAppQuit = true;
    autoUpdater.allowDowngrade = false;

    autoUpdater.on('checking-for-update', () => update({ status: STATUS.CHECKING, error: null }));
    autoUpdater.on('update-available', (info) => {
      log('update available', info && info.version);
      update({ status: STATUS.AVAILABLE, version: (info && info.version) || null, progress: null, error: null, checkedAt: now() });
    });
    autoUpdater.on('update-not-available', () => {
      update({ status: STATUS.NOT_AVAILABLE, version: null, progress: null, error: null, checkedAt: now() });
    });
    autoUpdater.on('download-progress', (progress) => {
      update({ status: STATUS.DOWNLOADING, progress: clampPercent(progress && progress.percent), error: null });
    });
    autoUpdater.on('update-downloaded', (info) => {
      log('update downloaded', info && info.version);
      update({ status: STATUS.DOWNLOADED, version: (info && info.version) || state.version, progress: 100, error: null });
    });
    autoUpdater.on('error', (err) => {
      log('error', err && err.message);
      update({ status: STATUS.ERROR, error: describeError(err), progress: null });
    });
  }

  /** Перевірити наявність оновлення. Не заважає завантаженню, що триває, і не скидає вже завантажене. */
  async function check() {
    if (!active) return getState();
    if (state.status === STATUS.CHECKING || state.status === STATUS.DOWNLOADING || state.status === STATUS.DOWNLOADED) {
      return getState();
    }
    try {
      await autoUpdater.checkForUpdates();
    } catch (err) {
      // Зазвичай помилку вже віддала подія 'error'; це страховка, якщо події не було.
      if (state.status === STATUS.CHECKING || state.status === STATUS.IDLE || state.status === STATUS.NOT_AVAILABLE) {
        update({ status: STATUS.ERROR, error: describeError(err), progress: null });
      }
    }
    if (state.status === STATUS.CHECKING) update({ status: STATUS.IDLE }); // апдейтер змовчав: нічого не знайдено
    return getState();
  }

  /** Завантажити знайдену версію (лише коли вона справді знайдена). */
  async function download() {
    if (!active || state.status !== STATUS.AVAILABLE) return getState();
    update({ status: STATUS.DOWNLOADING, progress: 0, error: null });
    try {
      await autoUpdater.downloadUpdate();
    } catch (err) {
      if (state.status === STATUS.DOWNLOADING) update({ status: STATUS.ERROR, error: describeError(err), progress: null });
    }
    return getState();
  }

  /** Закрити програму, тихо поставити завантажену версію й запустити її знову. */
  function install() {
    if (!active || state.status !== STATUS.DOWNLOADED) return false;
    autoUpdater.quitAndInstall(true, true);
    return true;
  }

  /** Перша перевірка через firstDelayMs, далі кожні intervalMs; помилки розклад не зупиняють. */
  function startAutoCheck({ firstDelayMs = FIRST_CHECK_DELAY_MS, intervalMs = CHECK_INTERVAL_MS } = {}) {
    if (!active || started) return;
    started = true;
    firstTimer = timers.setTimeout(() => {
      firstTimer = null;
      void check();
      intervalTimer = timers.setInterval(() => {
        void check();
      }, intervalMs);
      if (intervalTimer && typeof intervalTimer.unref === 'function') intervalTimer.unref();
    }, firstDelayMs);
    if (firstTimer && typeof firstTimer.unref === 'function') firstTimer.unref();
  }

  function stop() {
    if (firstTimer !== null) timers.clearTimeout(firstTimer);
    if (intervalTimer !== null) timers.clearInterval(intervalTimer);
    firstTimer = null;
    intervalTimer = null;
    started = false;
  }

  return { getState, check, download, install, startAutoCheck, stop };
}

module.exports = {
  createUpdateService,
  initialState,
  describeError,
  STATUS,
  FIRST_CHECK_DELAY_MS,
  CHECK_INTERVAL_MS,
};
