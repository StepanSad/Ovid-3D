// Тексти для вікна «Резервна копія» і екрана помилки: чому копія не вийшла й що сталося з файлом, який зберігали.
import type { Messages } from '../i18n/en';
import type { WriteState } from '../utils/downloadBlob';
import { BackupError } from './libraryBackup';

export type BackupTexts = Messages['backup'];

/** Помилка копіювання чи відновлення — словами для користувача */
export function backupErrorText(b: BackupTexts, e: unknown): string {
  if (e instanceof BackupError) {
    if (e.code === 'not-backup') return b.errNotBackup;
    if (e.code === 'newer') return b.errNewer;
    if (e.code === 'no-space') return e.space ? b.errNoSpace(e.space.free, e.space.need, e.space.drive) : b.errWrite;
    return b.errCorrupt;
  }
  return b.errFailed(e instanceof Error ? e.message : String(e));
}

/** Що відбувається з файлом копії після вікна «Зберегти як» */
export function writeText(b: BackupTexts, write: WriteState): string {
  switch (write.state) {
    case 'writing':
      return b.writing(write.received, write.total);
    case 'written':
      return b.written(write.size);
    case 'cancelled':
      return b.cancelled;
    default:
      return b.errWrite;
  }
}
