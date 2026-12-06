/**
 * Резервна копія бібліотеки: один файл .ovbak (усередині — звичайний ZIP, той самий склад, що й у посилки .ovd;
 * розширення різні, щоб копію не переплутати з посилкою) — оригінальні файли книжок, записи книжок (місце читання, закладки,
 * оформлення, місце на полиці), шафа (ряди, перегородки, підписи) і налаштування (тема полиці, шпалери, мова,
 * швидкість читання). Кеш розібраних сторінок не кладемо: він перебудується, коли книжку відкриють.
 * Бібліотека може бути й понад 4 ГБ (ZIP64, zip.ts); поки копія збирається, стежимо, щоб на диску профілю
 * лишалося місце (exportLibrary).
 *
 * Відновлення нічого не видаляє і не перезаписує навмання:
 *   • книжки, якої немає, — додаємо (разом із файлом; книжку без файлу в копії пропускаємо);
 *   • у наявної — беремо з копії місце читання й закладки, лише якщо в копії її читали пізніше;
 *   • шафу з копії ставимо, тільки коли полиця була порожня (нова установка чи інший комп'ютер);
 *   • налаштування — лише ті, яких тут ще немає.
 */
import { db, type BookRecord, type ClosetRecord } from '../db';
import type { Annotation } from '../components/shelf3d/annotations';
import { isPdfBuffer } from '../utils/fileFormat';
import { READING_SPEED_KEY } from '../components/shelf3d/readingTime';
import { CONTROLS_KEY } from '../controls/controls';
import { ZipError, ZipWriter, listZip, readZipEntry, type ZipEntry } from './zip';

export const BACKUP_FORMAT = 'ovid-library';
export const BACKUP_VERSION = 1;
export const LIBRARY_ENTRY = 'library.json';
const CLOSET_ID = 'main';

/** Налаштування, що переїжджають разом із бібліотекою: тема полиці, шпалери, мова, швидкість читання, керування */
export const BACKUP_SETTINGS = ['ovid_shelf_theme', 'ovid_wallpaper', 'ovid_locale', READING_SPEED_KEY, CONTROLS_KEY];

type LightRecord = Omit<BookRecord, 'id' | 'fileData' | 'parsedPages' | 'toc' | 'spineUrl' | 'lastRead'>;

export interface BackupBook extends LightRecord {
  /** ISO-дата, коли книжку читали востаннє */
  lastRead: string;
  /** Файл книжки в архіві */
  file?: string;
}

export interface BackupLibrary {
  format: typeof BACKUP_FORMAT;
  version: number;
  /** Версія Ovid, що зробила копію */
  app?: string;
  createdAt: string;
  books: BackupBook[];
  closet: Omit<ClosetRecord, 'id'> | null;
  settings: Record<string, string>;
  /** Позначки читача (маркер, підкреслення, закреслення, ручка); у копіях, зроблених до них, поля немає */
  annotations?: Annotation[];
  /** Посилка з книжками (parcel.ts): кому і чи разом із нотатками; у повній копії поля немає */
  parcel?: {
    to: string;
    withNotes: boolean;
    /** Марки на коробці (грань, місце в частках, поворот) — друг отримує коробку такою, якою її обклеїли */
    stamps?: { id: string; face: 'front' | 'right' | 'back' | 'left'; u: number; v: number; rot: number }[];
  };
}

export type BackupErrorCode = 'not-backup' | 'newer' | 'corrupt' | 'no-space';

/** Чого бракує на диску: скільки вільно, скільки потрібно щонайменше, який це диск («C:») */
export interface SpaceShortage {
  free: number;
  need: number;
  drive?: string;
}

export class BackupError extends Error {
  constructor(
    readonly code: BackupErrorCode,
    readonly space?: SpaceShortage
  ) {
    super(`backup: ${code}`);
    this.name = 'BackupError';
  }
}

function time(value: unknown): number {
  const t = new Date(value as string | number | Date).getTime();
  return Number.isFinite(t) ? t : 0;
}

function safeName(uuid: string): string {
  return uuid.replace(/[^A-Za-z0-9._-]/g, '_') || 'book';
}

function readSettings(): Record<string, string> {
  const settings: Record<string, string> = {};
  for (const key of BACKUP_SETTINGS) {
    try {
      const value = localStorage.getItem(key);
      if (value != null) settings[key] = value;
    } catch {
      /* сховище недоступне — без налаштувань */
    }
  }
  return settings;
}

export interface ExportResult {
  blob: Blob;
  books: number;
}

/** Розширення файлу копії: своє — не архів книжки (.fb2.zip відкривається як книжка) і не посилка (.ovd, parcel.ts) */
export const BACKUP_EXT = 'ovbak';
/** Тип Blob копії: нейтральний, щоб браузер не дописав до назви розширення архіву */
const BACKUP_MIME = 'application/octet-stream';

/** Скільки вільного місця лишаємо на диску профілю, поки збираємо копію: повний диск ламає й саму базу книжок */
export const KEEP_FREE_BYTES = 1024 * 1024 * 1024;
/** Як часто, у байтах доданих книжок, дивимось на вільне місце */
export const SPACE_CHECK_EVERY = 64 * 1024 * 1024;

/** Вільне місце на диску, де лежить профіль програми (там Chromium тримає великий Blob копії) */
export interface DiskSpace {
  free: number;
  /** Диск для повідомлення: «C:» */
  drive?: string;
}

export interface ExportOptions {
  app?: string;
  now?: Date;
  /** Після кожної книжки */
  onProgress?: (done: number, total: number) => void;
  /**
   * Скільки місця вільно на диску профілю (null — не знаємо). Копія збирається у великий Blob, який Chromium може
   * тримати на тому ж диску, а тоді вона ще лягає файлом: тож лишатися має щонайменше стільки, скільки вже зібрано,
   * і ще гігабайт. Інакше зупиняємось із 'no-space', доки диск не заповнився.
   */
  freeSpace?: () => Promise<DiskSpace | null>;
}

/** Уся бібліотека одним файлом .ovbak */
export async function exportLibrary(options: ExportOptions = {}): Promise<ExportResult> {
  const now = options.now ?? new Date();
  const ensureSpace = async (written: number): Promise<void> => {
    if (!options.freeSpace) return;
    let space: DiskSpace | null = null;
    try {
      space = await options.freeSpace();
    } catch {
      /* не вдалося спитати — копію через це не зупиняємо */
    }
    if (!space || !Number.isFinite(space.free)) return;
    const need = written + KEEP_FREE_BYTES;
    if (space.free < need) throw new BackupError('no-space', { free: space.free, need, drive: space.drive });
  };

  await ensureSpace(0);
  const records = await db.books.toArray();
  const zip = new ZipWriter(now);
  const books: BackupBook[] = [];
  let sinceCheck = 0;
  for (let i = 0; i < records.length; i++) {
    const rec = records[i];
    // по одній: важкі дані книжки читаємо, кладемо в архів і відпускаємо
    const data = await db.bookData.get(rec.uuid);
    const fileData = data?.fileData ?? rec.fileData;
    const { id, fileData: legacyFile, parsedPages, toc, spineUrl, lastRead, ...light } = rec;
    let file: string | undefined;
    if (fileData && fileData.byteLength > 0) {
      file = `files/${safeName(rec.uuid)}.${isPdfBuffer(fileData) ? 'pdf' : 'epub'}`;
      zip.add(file, fileData);
      sinceCheck += fileData.byteLength;
    }
    books.push({ ...light, lastRead: new Date(time(lastRead) || now.getTime()).toISOString(), ...(file ? { file } : {}) });
    options.onProgress?.(i + 1, records.length);
    if (sinceCheck >= SPACE_CHECK_EVERY) {
      sinceCheck = 0;
      await ensureSpace(zip.size);
    }
  }
  // підсумок: уся бібліотека вже в копії — місця має вистачити на неї всю
  await ensureSpace(zip.size);
  const closetRecord = await db.closet.get(CLOSET_ID);
  let closet: BackupLibrary['closet'] = null;
  if (closetRecord) {
    const { id, ...rest } = closetRecord;
    closet = rest;
  }
  const library: BackupLibrary = {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    ...(options.app ? { app: options.app } : {}),
    createdAt: now.toISOString(),
    books,
    closet,
    settings: readSettings(),
    annotations: await db.annotations.toArray(),
  };
  zip.add(LIBRARY_ENTRY, JSON.stringify(library));
  return { blob: zip.finish(BACKUP_MIME), books: books.length };
}

/** Назва файлу копії: «Ovid-бібліотека-2026-11-29.ovbak» */
export function backupFileName(prefix: string, now: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${prefix}-${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}.${BACKUP_EXT}`;
}

export interface BackupContents {
  blob: Blob;
  library: BackupLibrary;
  entries: Map<string, ZipEntry>;
}

/** Відкрити файл копії: перевіряє, що це справді копія Ovid і що ця версія її розуміє */
export async function readBackup(blob: Blob): Promise<BackupContents> {
  let list: ZipEntry[];
  try {
    list = await listZip(blob);
  } catch (e) {
    throw new BackupError(e instanceof ZipError && e.code === 'not-zip' ? 'not-backup' : 'corrupt');
  }
  const entries = new Map(list.map((e) => [e.name, e]));
  const libraryEntry = entries.get(LIBRARY_ENTRY);
  if (!libraryEntry) throw new BackupError('not-backup');
  let library: BackupLibrary;
  try {
    library = JSON.parse(new TextDecoder().decode(await readZipEntry(blob, libraryEntry)));
  } catch {
    throw new BackupError('corrupt');
  }
  if (!library || library.format !== BACKUP_FORMAT || !Array.isArray(library.books) || !(library.version >= 1)) {
    throw new BackupError('not-backup');
  }
  if (library.version > BACKUP_VERSION) throw new BackupError('newer');
  return { blob, library, entries };
}

export interface ImportPlan {
  /** Книжок у копії */
  total: number;
  /** Нових — додамо */
  added: number;
  /** Уже є, але в копії читали пізніше — візьмемо місце читання й закладки */
  newer: number;
  /** Уже є, без змін */
  same: number;
  /** Нових, але без файлу в копії — пропустимо */
  missing: number;
  /** Позначок читача, яких тут ще немає (у книжках, що будуть на полиці) */
  annotations: number;
}

/** Позначки з копії, яких тут ще немає, — лише для книжок, що є (чи будуть) на полиці */
async function newAnnotations(contents: BackupContents, uuids: Set<string>): Promise<Annotation[]> {
  const list = contents.library.annotations ?? [];
  if (list.length === 0) return [];
  const have = new Set((await db.annotations.toArray()).map((a) => a.id));
  return list.filter((a) => a && typeof a.id === 'string' && !have.has(a.id) && uuids.has(a.bookUuid));
}

function isNewer(book: BackupBook, current: BookRecord): boolean {
  return time(book.lastRead) > time(current.lastRead);
}

function hasFile(contents: BackupContents, book: BackupBook): boolean {
  return !!book.file && contents.entries.has(book.file);
}

/** Що зробить відновлення (нічого не змінює) */
export async function planImport(contents: BackupContents): Promise<ImportPlan> {
  const existing = new Map((await db.books.toArray()).map((b) => [b.uuid, b]));
  const plan: ImportPlan = { total: contents.library.books.length, added: 0, newer: 0, same: 0, missing: 0, annotations: 0 };
  const willHave = new Set(existing.keys());
  for (const book of contents.library.books) {
    const current = existing.get(book.uuid);
    if (!current) {
      if (hasFile(contents, book)) {
        plan.added++;
        willHave.add(book.uuid);
      } else plan.missing++;
    } else if (isNewer(book, current)) plan.newer++;
    else plan.same++;
  }
  plan.annotations = (await newAnnotations(contents, willHave)).length;
  return plan;
}

export interface ImportResult {
  added: number;
  updated: number;
  /** Поставили шафу з копії (полиця була порожня) */
  closet: boolean;
  /** Скільки налаштувань узято з копії */
  settings: number;
  /** Скільки позначок читача повернулося з копії */
  annotations: number;
}

/** Відновити з копії (див. правила вгорі файлу); onProgress — після кожної книжки копії */
export async function importLibrary(
  contents: BackupContents,
  onProgress?: (done: number, total: number) => void
): Promise<ImportResult> {
  const { blob, library } = contents;
  const before = await db.books.toArray();
  const existing = new Map(before.map((b) => [b.uuid, b]));
  const result: ImportResult = { added: 0, updated: 0, closet: false, settings: 0, annotations: 0 };

  for (let i = 0; i < library.books.length; i++) {
    const book = library.books[i];
    const current = existing.get(book.uuid);
    if (!current) {
      if (hasFile(contents, book)) {
        let bytes: Uint8Array;
        try {
          bytes = await readZipEntry(blob, contents.entries.get(book.file!)!);
        } catch {
          throw new BackupError('corrupt');
        }
        const fileData = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
        const { file, lastRead, ...light } = book;
        // книжку з посилки (без нотаток) ще не читали: «давно», щоб стрічка-ляссе лишилась на тій, що читають
        const fallback = library.parcel ? 0 : Date.now();
        const record = { ...light, lastRead: new Date(time(lastRead) || fallback) } as BookRecord;
        // запис книжки і її файл — разом: половинчастої книжки на полиці не буває
        await db.transaction('rw', db.books, db.bookData, async () => {
          await db.bookData.put({ uuid: book.uuid, fileData });
          await db.books.add(record);
        });
        existing.set(book.uuid, record);
        result.added++;
      }
    } else if (isNewer(book, current) && current.id != null) {
      await db.books.update(current.id, {
        progress: book.progress,
        lastRead: new Date(time(book.lastRead)),
        bookmarks: book.bookmarks,
        hideBookmarkTabs: book.hideBookmarkTabs,
      });
      result.updated++;
    }
    onProgress?.(i + 1, library.books.length);
  }

  if (before.length === 0 && library.closet) {
    await db.closet.put({ ...library.closet, id: CLOSET_ID });
    result.closet = true;
  }

  // позначки читача: яких тут ще немає (за id), для книжок, що тепер на полиці
  const back = await newAnnotations(contents, new Set(existing.keys()));
  if (back.length > 0) {
    await db.annotations.bulkPut(back);
    result.annotations = back.length;
  }

  for (const [key, value] of Object.entries(library.settings ?? {})) {
    if (!BACKUP_SETTINGS.includes(key) || typeof value !== 'string') continue;
    try {
      if (localStorage.getItem(key) == null) {
        localStorage.setItem(key, value);
        result.settings++;
      }
    } catch {
      /* сховище недоступне — налаштування лишаються як є */
    }
  }
  return result;
}
