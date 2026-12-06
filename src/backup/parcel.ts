/**
 * Посилка з книжками: обрані книжки одним файлом .ovd — той самий формат, що й копія бібліотеки (library.json і
 * файли книжок у ZIP), лише з позначкою «кому». Отримувач відкриває її тим самим шляхом, що й копію
 * (readBackup → planImport → importLibrary): нічого не стирається, додається те, чого бракує.
 *
 * Типово кладемо книжку з її оформленням (обкладинка, колір палітурки й зрізу, товщина) — без місця читання,
 * закладок і нотаток: це особисте. За бажанням (withNotes) — разом із ними; тоді посилка собі на інший комп'ютер
 * заміняє резервну копію. Місце на полиці не кладемо ніколи: шафа в отримувача своя.
 */
import { db } from '../db';
import { isPdfBuffer } from '../utils/fileFormat';
import {
  BACKUP_FORMAT,
  BACKUP_VERSION,
  BackupError,
  LIBRARY_ENTRY,
  type BackupBook,
  type BackupLibrary,
  type ExportResult,
} from './libraryBackup';
import { ZipError, ZipWriter } from './zip';

const PARCEL_MIME = 'application/octet-stream';
/** Розширення посилки; резервна копія — .ovbak (BACKUP_EXT), щоб одне не прийняти за інше */
export const PARCEL_EXT = 'ovd';
/** Найдовше ім'я адресата в назві файлу */
const MAX_NAME = 60;

export interface ParcelOptions {
  /** Кому (як вписали на ярлику) */
  to: string;
  /** Разом із місцем читання, закладками й нотатками */
  withNotes: boolean;
  /** Марки на коробці — друг побачить ту саму коробку */
  stamps?: { id: string; face: 'front' | 'right' | 'back' | 'left'; u: number; v: number; rot: number }[];
  app?: string;
  now?: Date;
  onProgress?: (done: number, total: number) => void;
}

function safeName(uuid: string): string {
  return uuid.replace(/[^A-Za-z0-9._-]/g, '_') || 'book';
}

/** Посилка з книжками uuids (у цьому порядку); книжки, яких уже немає, пропускаємо */
export async function exportParcel(uuids: string[], options: ParcelOptions): Promise<ExportResult> {
  const now = options.now ?? new Date();
  const records = await db.books.where('uuid').anyOf(uuids).toArray();
  const byUuid = new Map(records.map((r) => [r.uuid, r]));
  const ordered = uuids.map((u) => byUuid.get(u)).filter((r): r is NonNullable<typeof r> => !!r);
  const zip = new ZipWriter(now);
  const books: BackupBook[] = [];
  try {
    for (let i = 0; i < ordered.length; i++) {
      const rec = ordered[i];
      const data = await db.bookData.get(rec.uuid);
      const fileData = data?.fileData ?? rec.fileData;
      // без важкого, без місця на полиці; особисте — лише якщо просили
      const {
        id,
        fileData: legacyFile,
        parsedPages,
        toc,
        spineUrl,
        lastRead,
        shelf_row,
        shelf_col,
        shelf_position,
        progress,
        bookmarks,
        hideBookmarkTabs,
        ...look
      } = rec;
      let file: string | undefined;
      if (fileData && fileData.byteLength > 0) {
        file = `files/${safeName(rec.uuid)}.${isPdfBuffer(fileData) ? 'pdf' : 'epub'}`;
        zip.add(file, fileData);
      }
      const personal = options.withNotes
        ? {
            progress,
            lastRead: new Date(new Date(lastRead).getTime() || now.getTime()).toISOString(),
            ...(bookmarks ? { bookmarks } : {}),
            ...(hideBookmarkTabs ? { hideBookmarkTabs } : {}),
          }
        : // «читали» на початку епохи: у того, в кого книжка вже є, посилка нічого не перепише
          { progress: 0, lastRead: new Date(0).toISOString() };
      books.push({ ...look, ...personal, ...(file ? { file } : {}) });
      options.onProgress?.(i + 1, ordered.length);
    }
    const uuidSet = new Set(books.map((b) => b.uuid));
    const annotations = options.withNotes ? (await db.annotations.toArray()).filter((a) => uuidSet.has(a.bookUuid)) : [];
    const library: BackupLibrary = {
      format: BACKUP_FORMAT,
      version: BACKUP_VERSION,
      ...(options.app ? { app: options.app } : {}),
      createdAt: now.toISOString(),
      books,
      closet: null,
      settings: {},
      annotations,
      parcel: { to: options.to.trim(), withNotes: options.withNotes, ...(options.stamps ? { stamps: options.stamps.map((s) => ({ ...s })) } : {}) },
    };
    zip.add(LIBRARY_ENTRY, JSON.stringify(library));
    return { blob: zip.finish(PARCEL_MIME), books: books.length };
  } catch (e) {
    if (e instanceof ZipError && e.code === 'too-big') throw new BackupError('too-big');
    throw e;
  }
}

/** Ім'я адресата, придатне для назви файлу (без \ / : * ? " < > | і керівних символів) */
export function addresseeForFile(to: string): string {
  return to
    .replace(/[\u0000-\u001f\\/:*?"<>|]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[. ]+$/, '')
    .slice(0, MAX_NAME)
    .trim();
}

/** Назва файлу посилки: «Посилка — Оля.ovd»; без адресата — «Посилка.ovd» */
export function parcelFileName(prefix: string, to: string): string {
  const name = addresseeForFile(to);
  return `${name ? `${prefix} — ${name}` : prefix}.${PARCEL_EXT}`;
}
