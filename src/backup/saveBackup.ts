/** «Зберегти копію»: уся бібліотека файлом .ovbak — з вікна резервної копії і з вікна помилки */
import { loadAppInfo } from '../about/aboutInfo';
import { downloadBlob, type WriteState } from '../utils/downloadBlob';
import { backupFileName, exportLibrary } from './libraryBackup';

export interface SavedBackup {
  books: number;
  file: string;
  /** Перестати стежити за записом файлу (вікно закрили) */
  stop: () => void;
}

/**
 * Збирає копію й віддає її на «Зберегти як». Перед тим і під час збирання дивиться, чи вистачає місця на диску
 * профілю (exportLibrary). onWrite — що сталося з файлом після вікна «Зберегти як» (лише в програмі).
 */
export async function saveLibraryBackup(
  prefix: string,
  onProgress?: (done: number, total: number) => void,
  onWrite?: (write: WriteState) => void
): Promise<SavedBackup> {
  const info = await loadAppInfo();
  const { blob, books } = await exportLibrary({
    app: info.version,
    onProgress,
    freeSpace: async () => (await window.electronAPI?.getFreeSpace?.()) ?? null,
  });
  const file = backupFileName(prefix);
  const stop = downloadBlob(blob, file, onWrite);
  return { books, file, stop };
}
