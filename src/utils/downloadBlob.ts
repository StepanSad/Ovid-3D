/** Що головний процес програми (public/download-report.js) повідомляє про файл, який зберігає користувач */
export interface DownloadState {
  /** Номер завантаження: вікно стежить лише за своїм */
  id: number;
  /** started — відкрилося вікно «Зберегти як»; решта — хід і кінець запису */
  state: 'started' | 'progressing' | 'completed' | 'cancelled' | 'interrupted';
  name: string;
  /** Куди збережено (порожньо, поки користувач не вибрав або якщо скасував) */
  path: string;
  received: number;
  total: number;
}

/** Що відбувається з файлом, який користувач зберігає: іде запис, готово, скасовано чи не вдалося */
export type WriteState =
  | { state: 'writing'; received: number; total: number }
  | { state: 'written'; path: string; size: number }
  | { state: 'cancelled' }
  | { state: 'failed' };

function toWriteState(s: DownloadState): WriteState | null {
  switch (s.state) {
    case 'progressing':
      return { state: 'writing', received: s.received, total: s.total };
    case 'completed':
      return { state: 'written', path: s.path, size: s.received };
    case 'cancelled':
      return { state: 'cancelled' };
    case 'interrupted':
      return { state: 'failed' };
    default:
      return null;
  }
}

/**
 * Зберегти Blob файлом: у програмі відкриється звичайне вікно «Зберегти як».
 * onWrite (лише в програмі) дізнається, що сталося з файлом: іде запис, готово, скасовано чи не вдалося. Повертає
 * функцію «більше не стежити».
 */
export function downloadBlob(blob: Blob, name: string, onWrite?: (write: WriteState) => void): () => void {
  let unsubscribe: (() => void) | undefined;
  const stop = () => {
    unsubscribe?.();
    unsubscribe = undefined;
  };
  if (onWrite && window.electronAPI?.onDownloadState) {
    // свій файл упізнаємо за першим «started» після кліку: рештки попереднього завантаження мають інший номер
    let mine: number | null = null;
    unsubscribe = window.electronAPI.onDownloadState((s) => {
      if (mine === null) {
        if (s.state !== 'started') return;
        mine = s.id;
        return;
      }
      if (s.id !== mine) return;
      const write = toWriteState(s);
      if (!write) return;
      if (write.state !== 'writing') stop();
      onWrite(write);
    });
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  a.remove();
  // посилання живе, доки файл не забрали (велику посилку зберігати довго)
  window.setTimeout(() => URL.revokeObjectURL(url), 10 * 60 * 1000);
  return stop;
}
