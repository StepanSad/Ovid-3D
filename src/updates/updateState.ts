/** Стан автооновлення, який головний процес Electron (public/updater.js) віддає вікну. */

export type UpdateStatus =
  | 'disabled' // dev-запуск або звичайний браузер: оновлень немає
  | 'idle' // ще не перевіряли
  | 'checking'
  | 'available' // знайдено нову версію, ще не завантажена
  | 'not-available' // встановлена найновіша
  | 'downloading'
  | 'downloaded' // готово до встановлення
  | 'error';

export interface UpdateState {
  status: UpdateStatus;
  /** Версія, що чекає на оновлення (available / downloading / downloaded). */
  version: string | null;
  /** 0..100 під час завантаження. */
  progress: number | null;
  /** Короткий текст останньої помилки. */
  error: string | null;
  /** Коли востаннє отримали відповідь про оновлення (мс від епохи). */
  checkedAt: number | null;
}

export const UPDATES_UNAVAILABLE: UpdateState = {
  status: 'disabled',
  version: null,
  progress: null,
  error: null,
  checkedAt: null,
};

/** Є що встановити: нову версію знайдено або вже завантажено (звідси позначка на кнопці «?»). */
export function hasUpdateToInstall(state: UpdateState): boolean {
  return state.status === 'available' || state.status === 'downloaded';
}

/** localStorage: версія, про яку вже показали вікно «Вийшла нова версія» (воно — лише раз на версію) */
export const UPDATE_PROMPTED_KEY = 'ovid_update_prompted';

/**
 * Чи показати вікно оновлення зараз: є що встановити, про цю версію ще не питали, і людина не зайнята
 * (читає чи має відкриту іншу картку — тоді вікно зачекає до полиці).
 */
export function shouldPromptUpdate(state: UpdateState, promptedVersion: string | null, busy: boolean): boolean {
  return !busy && hasUpdateToInstall(state) && !!state.version && state.version !== promptedVersion;
}
