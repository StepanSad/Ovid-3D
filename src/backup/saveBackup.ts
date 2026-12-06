/** «Зберегти копію»: уся бібліотека файлом .ovd — з вікна резервної копії і з вікна помилки */
import { loadAppInfo } from '../about/aboutInfo';
import { downloadBlob } from '../utils/downloadBlob';
import { backupFileName, exportLibrary } from './libraryBackup';

export async function saveLibraryBackup(
  prefix: string,
  onProgress?: (done: number, total: number) => void
): Promise<{ books: number; file: string }> {
  const info = await loadAppInfo();
  const { blob, books } = await exportLibrary({ app: info.version, onProgress });
  const file = backupFileName(prefix);
  downloadBlob(blob, file);
  return { books, file };
}
