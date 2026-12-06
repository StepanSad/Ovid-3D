import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { downloadBlob, type DownloadState, type WriteState } from '../../src/utils/downloadBlob';

type Listener = (state: DownloadState) => void;

const state = (over: Partial<DownloadState>): DownloadState => ({ id: 1, state: 'progressing', name: 'x.ovbak', path: '', received: 0, total: 0, ...over });

let clicked: Array<{ href: string; download: string }>;
let listeners: Set<Listener>;
let unsubscribe: ReturnType<typeof vi.fn>;

function useElectron() {
  unsubscribe = vi.fn();
  window.electronAPI = {
    minimize: () => {},
    maximizeToggle: () => {},
    close: () => {},
    isMaximized: async () => false,
    toggleFullscreen: () => {},
    onMaximizeChange: () => () => {},
    onDownloadState: (cb: Listener) => {
      listeners.add(cb);
      return () => {
        unsubscribe();
        listeners.delete(cb);
      };
    },
  };
}

/** Головний процес повідомляє вікну про своє завантаження */
const emit = (s: DownloadState) => [...listeners].forEach((l) => l(s));

beforeEach(() => {
  clicked = [];
  listeners = new Set();
  // jsdom не вміє ні створювати посилання на Blob, ні «скачувати» — підміняємо те, що зачіпає downloadBlob
  URL.createObjectURL = vi.fn(() => 'blob:ovid-test');
  URL.revokeObjectURL = vi.fn();
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    clicked.push({ href: this.href, download: this.download });
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  delete window.electronAPI;
});

describe('downloadBlob', () => {
  it('hands the file to the «Зберегти як» window by its name', () => {
    downloadBlob(new Blob(['x']), 'Ovid-бібліотека.ovbak');
    expect(clicked).toEqual([{ href: 'blob:ovid-test', download: 'Ovid-бібліотека.ovbak' }]);
    expect(document.querySelector('a[download]')).toBeNull();
  });

  it('works outside the app too: nothing to watch, and stop is harmless', () => {
    const writes: WriteState[] = [];
    const stop = downloadBlob(new Blob(['x']), 'a.ovbak', (w) => writes.push(w));
    expect(clicked).toHaveLength(1);
    expect(() => stop()).not.toThrow();
    expect(writes).toEqual([]);
  });

  it('follows its own file: how far the writing has got, then where it ended up', () => {
    useElectron();
    const writes: WriteState[] = [];
    downloadBlob(new Blob(['x']), 'x.ovbak', (w) => writes.push(w));
    expect(listeners.size).toBe(1);

    emit(state({ state: 'started' })); // відкрилося «Зберегти як» — вікну ще нема що показати
    expect(writes).toEqual([]);
    emit(state({ state: 'progressing', received: 100, total: 400 }));
    emit(state({ state: 'completed', path: 'D:/x.ovbak', received: 400, total: 400 }));
    expect(writes).toEqual([
      { state: 'writing', received: 100, total: 400 },
      { state: 'written', path: 'D:/x.ovbak', size: 400 },
    ]);
    // кінець — і слухача знято сам
    expect(unsubscribe).toHaveBeenCalledTimes(1);
    expect(listeners.size).toBe(0);
  });

  it('ignores a file that was still being written before: only the first «started» after the click is its own', () => {
    useElectron();
    const writes: WriteState[] = [];
    downloadBlob(new Blob(['x']), 'x.ovbak', (w) => writes.push(w));

    // старе завантаження (посилка) ще дописується й нас не стосується: ні хід, ні кінець
    emit(state({ id: 7, state: 'progressing', received: 5 }));
    emit(state({ id: 7, state: 'completed', received: 9 }));
    expect(writes).toEqual([]);
    expect(listeners.size).toBe(1);

    emit(state({ id: 8, state: 'started' }));
    emit(state({ id: 7, state: 'interrupted' }));
    emit(state({ id: 8, state: 'cancelled' }));
    expect(writes).toEqual([{ state: 'cancelled' }]);
  });

  it('reports an interrupted file as failed', () => {
    useElectron();
    const writes: WriteState[] = [];
    downloadBlob(new Blob(['x']), 'x.ovbak', (w) => writes.push(w));
    emit(state({ state: 'started' }));
    emit(state({ state: 'interrupted' }));
    expect(writes).toEqual([{ state: 'failed' }]);
    expect(listeners.size).toBe(0);
  });

  it('stops following when asked, and not twice', () => {
    useElectron();
    const writes: WriteState[] = [];
    const stop = downloadBlob(new Blob(['x']), 'x.ovbak', (w) => writes.push(w));
    emit(state({ state: 'started' }));
    stop();
    stop();
    emit(state({ state: 'progressing', received: 1 }));
    expect(writes).toEqual([]);
    expect(unsubscribe).toHaveBeenCalledTimes(1);
  });

  it('does not subscribe when nobody asked for the news (a parcel)', () => {
    useElectron();
    downloadBlob(new Blob(['x']), 'x.ovd');
    expect(listeners.size).toBe(0);
  });
});
