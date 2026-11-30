import Dexie, { Table } from 'dexie';
import type { Bookmark } from './components/shelf3d/bookmarks';
import type { Annotation } from './components/shelf3d/annotations';

export interface RenderPageItem {
  type: 'text' | 'image';
  lines?: string[];
  isHeading?: boolean;
  dataUrl?: string;
  w?: number;
  h?: number;
  isFullPage?: boolean;
  fullBleed?: boolean;
  spread?: 'left' | 'right';
  /** Показати лише цю частину картинки (у її пікселях): порожні поля полотна обрізано */
  crop?: { x: number; y: number; w: number; h: number };
}

export interface RenderBookPage {
  items: RenderPageItem[];
  /** LAYOUT_VERSION, з якою розібрано сторінку (див. shelf3d/useBookPages.ts) */
  v?: number;
}

export interface TocItem {
  id: string;
  label: string;
  href: string;
  spineIndex: number;
  pageNumber?: number;
  isDivider?: boolean;
}

export interface BookRecord {
  id?: number;
  uuid: string;
  title: string;
  author: string;
  coverUrl?: string;
  spineUrl?: string;
  spineColor?: string;
  spineRatio?: number;
  edgeColor?: string; // Колір зрізу сторінок (Sprayed Edges)
  pageCount?: number;
  embossStrength?: number; // Сила 3D-тиснення (0.0 - 3.0)
  progress: number;
  lastRead: Date;
  // Важкі поля НЕ зберігаються в таблиці books (шелф читає її цілком, а PDF із кешем сторінок —
  // це сотні мегабайтів і падіння вкладки). Вони лежать у таблиці bookData; у BookRecord вони
  // з'являються лише в пам'яті — після `loadBookWithData`.
  fileData?: ArrayBuffer;
  shelf_row?: number;
  shelf_col?: number;
  shelf_position?: number;
  parsedPages?: RenderBookPage[]; // Кешовані розпарсені сторінки для миттєвого відкриття
  toc?: TocItem[];                // Кешований зміст з точними номерами сторінок
  /** Закладки-язички (легкі, тож лежать просто в записі книги; див. shelf3d/bookmarks.ts) */
  bookmarks?: Bookmark[];
  /** Не показувати кінчики закладок на зрізі книжки на полиці (картка редагування) */
  hideBookmarkTabs?: boolean;
}

/** Важкі дані книги: оригінальний файл і кеш розібраних сторінок. Ключ — uuid книги. */
export interface BookData {
  uuid: string;
  fileData: ArrayBuffer;
  parsedPages?: RenderBookPage[];
  toc?: TocItem[];
}

/**
 * Шафа з широкими полицями (один запис, id 'main'): межі, кількість полиць, перегородки, підписи секцій.
 * Логіка — у components/shelf3d/closet.ts; тут лише форма запису.
 */
export interface ClosetRecord {
  id: string;
  left: number;
  right: number;
  rows: number;
  dividers: { id: number; row: number; x: number }[];
  labels: Record<string, string>;
  nextId: number;
}

/** Ключ у localStorage: запис, який міграція читала в момент падіння (див. migrateHeavyFields). */
export const MIGRATION_POISON_KEY = 'ovid-migrating-key';

const lsGet = (k: string): string | null => {
  try {
    return localStorage.getItem(k);
  } catch {
    return null;
  }
};
const lsSet = (k: string, v: string | null) => {
  try {
    if (v === null) localStorage.removeItem(k);
    else localStorage.setItem(k, v);
  } catch {
    /* сховище недоступне — міграція все одно відпрацює */
  }
};

/**
 * v1 → v2: виносить fileData / parsedPages / toc з books у bookData, записи читаються по одному.
 * Кеш сторінок PDF не переносимо (це кеш: перебудується з файлу при відкритті, а на диску він
 * займає сотні мегабайтів). Кеш EPUB переносимо як є.
 *
 * Якщо вкладка впала просто під час читання якогось запису (надто великий), ключ цього запису
 * лишається в localStorage; наступний запуск такий запис видаляє, не читаючи, щоб застосунок
 * не падав у циклі.
 */
export async function migrateHeavyFields(tx: {
  table: (name: string) => any;
}): Promise<void> {
  const books = tx.table('books');
  const data = tx.table('bookData');
  const keys = (await books.toCollection().primaryKeys()) as number[];
  const poisoned = lsGet(MIGRATION_POISON_KEY);

  for (const key of keys) {
    if (poisoned !== null && String(key) === poisoned) {
      await books.delete(key);
      continue;
    }
    lsSet(MIGRATION_POISON_KEY, String(key));
    const rec = await books.get(key);
    if (!rec) continue;
    const { fileData, parsedPages, toc, ...light } = rec as BookRecord;
    const isPdfCache = !!parsedPages?.some((p) => p.items?.some((i) => i.fullBleed));
    if (fileData) {
      await data.put({
        uuid: rec.uuid,
        fileData,
        parsedPages: isPdfCache ? undefined : parsedPages,
        toc: isPdfCache ? undefined : toc,
      } as BookData);
    }
    await books.put(light);
  }
  lsSet(MIGRATION_POISON_KEY, null);
}

export class OvidLocalDB extends Dexie {
  books!: Table<BookRecord, number>;
  bookData!: Table<BookData, string>;
  closet!: Table<ClosetRecord, string>;
  annotations!: Table<Annotation, string>;

  constructor() {
    super('OvidDesktopDB');
    // Індекси Dexie потрібні лише для полів, за якими робиться пошук (where)
    this.version(1).stores({
      books: '++id, uuid, title, progress, lastRead, shelf_row, shelf_col'
    });
    this.version(2)
      .stores({
        books: '++id, uuid, title, progress, lastRead, shelf_row, shelf_col',
        bookData: 'uuid',
      })
      .upgrade((tx) => migrateHeavyFields(tx));
    // v3: шафа з широкими полицями. Старі позиції книжок переносить closetStore.loadOrMigrateCloset —
    // у тій самій транзакції, що й запис шафи, тож половинчастого переносу не буває.
    this.version(3).stores({ closet: 'id' });
    // v4: позначки читача (маркер, підкреслення, закреслення, ручка) — окремо від записів книжок, бо полиця читає
    // таблицю books цілком, а позначок у книжці можуть бути сотні
    this.version(4).stores({ annotations: 'id, bookUuid' });
  }
}

/** Книга разом із важкими даними (для читання/розбору). Читає bookData; старі записи — запасний варіант. */
export async function loadBookWithData(record: BookRecord): Promise<BookRecord> {
  const data = await db.bookData.get(record.uuid);
  return {
    ...record,
    fileData: data?.fileData ?? record.fileData,
    parsedPages: data?.parsedPages ?? record.parsedPages,
    toc: data?.toc ?? record.toc,
  };
}

export const db = new OvidLocalDB();