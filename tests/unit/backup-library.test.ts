import 'fake-indexeddb/auto';
import Dexie from 'dexie';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ZipWriter, readBlobBytes } from '../../src/backup/zip';

const DB_NAME = 'OvidDesktopDB';

async function openFresh() {
  vi.resetModules();
  const dbMod = await import('../../src/db');
  await dbMod.db.open();
  const backup = await import('../../src/backup/libraryBackup');
  return { ...dbMod, ...backup };
}

/** Новий комп'ютер: інша база і порожнє сховище */
async function wipe(db: Dexie) {
  db.close();
  await Dexie.delete(DB_NAME);
  localStorage.clear();
}

const fileOf = (seed: number, size = 3000) => new Uint8Array(size).map((_, i) => (i * seed) & 0xff).buffer;

const bookRecord = (uuid: string, lastRead: string, extra: Record<string, unknown> = {}) => ({
  uuid,
  title: `Книжка ${uuid}`,
  author: 'Автор',
  coverUrl: 'data:image/png;base64,AAAA',
  spineUrl: 'data:image/png;base64,SPINE',
  spineColor: '#162238',
  spineRatio: 0.2,
  pageCount: 300,
  progress: 10,
  lastRead: new Date(lastRead),
  shelf_row: 1,
  shelf_col: 0,
  shelf_position: 0,
  ...extra,
});

async function codeOf(p: Promise<unknown>): Promise<string | undefined> {
  try {
    await p;
  } catch (e) {
    return (e as { code?: string }).code ?? String(e);
  }
  return undefined;
}

beforeEach(async () => {
  localStorage.clear();
  await Dexie.delete(DB_NAME);
});

afterEach(async () => {
  vi.resetModules();
  await Dexie.delete(DB_NAME);
  localStorage.clear();
});

describe('library backup', () => {
  it('moves the whole library to a new computer: books, files, reading places, closet and settings', async () => {
    const mark = { id: 'm1', page: 40, color: '#c8553d', anchor: 'початок', createdAt: 5 };
    let lib = await openFresh();
    await lib.db.books.add(bookRecord('a', '2026-11-20T10:00:00Z', { progress: 42, bookmarks: [mark], shelf_col: 3, shelf_position: 2 }) as any);
    await lib.db.books.add(bookRecord('b', '2026-11-21T10:00:00Z', { edgeColor: '#aa3311', hideBookmarkTabs: true }) as any);
    await lib.db.bookData.put({ uuid: 'a', fileData: fileOf(3), parsedPages: [{ items: [] }] });
    await lib.db.bookData.put({ uuid: 'b', fileData: fileOf(5, 5000) });
    const closet = { id: 'main', left: -3, right: 4, rows: 5, dividers: [{ id: 3, row: 1, x: 0.5 }], labels: { '1:3': 'Фентезі' }, nextId: 4 };
    await lib.db.closet.put(closet);
    localStorage.setItem('ovid_shelf_theme', 'steel');
    localStorage.setItem('ovid_reading_speed', '{"wpm":240,"samples":9}');
    localStorage.setItem('ovid_controls', '{"v":1,"lookRotate":true}');
    localStorage.setItem('ovid_whats_new_seen', '1.3.0'); // не налаштування — не переїжджає
    // позначки читача: маркер у книжці a і штрих ручки в книжці b; позначка книжки, якої немає, — сирота
    const marker = { id: 'n1', bookUuid: 'a', kind: 'highlight' as const, color: '#ffd54a', page: 3, start: 10, end: 20, quote: 'щось там', createdAt: 1 };
    const ink = { id: 'n2', bookUuid: 'b', kind: 'ink' as const, color: '#2a5db0', width: 3, page: 0, points: [0.1, 0.1, 0.2, 0.2], anchor: '', createdAt: 2 };
    await lib.db.annotations.bulkPut([marker, ink, { ...marker, id: 'n3', bookUuid: 'gone' }]);

    const progress: number[] = [];
    const { blob, books } = await lib.exportLibrary({ app: '1.4.0', now: new Date('2026-11-29T12:00:00Z'), onProgress: (d) => progress.push(d) });
    expect(books).toBe(2);
    expect(progress).toEqual([1, 2]);
    const keep = new Blob([await readBlobBytes(blob)]);

    await wipe(lib.db);
    lib = await openFresh();
    const contents = await lib.readBackup(keep);
    expect(contents.library).toMatchObject({ format: 'ovid-library', version: 1, app: '1.4.0', createdAt: '2026-11-29T12:00:00.000Z' });
    expect(await lib.planImport(contents)).toEqual({ total: 2, added: 2, newer: 0, same: 0, missing: 0, annotations: 2 });

    const result = await lib.importLibrary(contents);
    // тема, швидкість читання й налаштування керування
    expect(result).toEqual({ added: 2, updated: 0, closet: true, settings: 3, annotations: 2 });

    const a = await lib.db.books.where('uuid').equals('a').first();
    expect(a).toMatchObject({ title: 'Книжка a', progress: 42, bookmarks: [mark], shelf_row: 1, shelf_col: 3, shelf_position: 2, coverUrl: 'data:image/png;base64,AAAA' });
    expect(a!.lastRead).toEqual(new Date('2026-11-20T10:00:00Z'));
    // корінець перемалюється сам, кеш сторінок перебудується при відкритті
    expect(a!.spineUrl).toBeUndefined();
    expect((await lib.db.books.where('uuid').equals('b').first())).toMatchObject({ edgeColor: '#aa3311', hideBookmarkTabs: true });
    const dataA = await lib.db.bookData.get('a');
    expect(Array.from(new Uint8Array(dataA!.fileData))).toEqual(Array.from(new Uint8Array(fileOf(3))));
    expect(dataA!.parsedPages).toBeUndefined();
    expect((await lib.db.bookData.get('b'))!.fileData.byteLength).toBe(5000);
    expect(await lib.db.closet.get('main')).toEqual(closet);
    expect(localStorage.getItem('ovid_shelf_theme')).toBe('steel');
    expect(localStorage.getItem('ovid_reading_speed')).toBe('{"wpm":240,"samples":9}');
    expect(localStorage.getItem('ovid_controls')).toBe('{"v":1,"lookRotate":true}');
    expect(localStorage.getItem('ovid_whats_new_seen')).toBeNull();
    expect((await lib.db.annotations.toArray()).sort((x, y) => x.id.localeCompare(y.id))).toEqual([marker, ink]);

    // ту саму копію ще раз — позначки не двояться
    expect((await lib.planImport(contents)).annotations).toBe(0);
  });

  it('merges into a library that already has books without deleting or overwriting anything newer', async () => {
    let lib = await openFresh();
    await lib.db.books.add(bookRecord('kept', '2026-11-10T00:00:00Z', { progress: 5 }) as any);
    await lib.db.books.add(bookRecord('behind', '2026-11-10T00:00:00Z', { progress: 5 }) as any);
    await lib.db.books.add(bookRecord('fresh', '2026-11-10T00:00:00Z') as any);
    await lib.db.books.add(bookRecord('nofile', '2026-11-10T00:00:00Z') as any);
    for (const uuid of ['kept', 'behind', 'fresh']) await lib.db.bookData.put({ uuid, fileData: fileOf(7) });
    await lib.db.closet.put({ id: 'main', left: -2, right: 2, rows: 4, dividers: [], labels: {}, nextId: 1 });
    localStorage.setItem('ovid_shelf_theme', 'steel');
    localStorage.setItem('ovid_wallpaper', 'damask');
    const { blob } = await lib.exportLibrary();
    const keep = new Blob([await readBlobBytes(blob)]);

    // інший комп'ютер: дві книжки вже є, одну з них там читали пізніше
    await wipe(lib.db);
    lib = await openFresh();
    await lib.db.books.add(bookRecord('kept', '2026-11-25T00:00:00Z', { progress: 90 }) as any);
    await lib.db.books.add(bookRecord('behind', '2026-11-01T00:00:00Z', { progress: 1 }) as any);
    await lib.db.books.add(bookRecord('own', '2026-11-01T00:00:00Z') as any);
    const ownCloset = { id: 'main', left: -5, right: 5, rows: 6, dividers: [], labels: {}, nextId: 1 };
    await lib.db.closet.put(ownCloset);
    localStorage.setItem('ovid_shelf_theme', 'oak');

    const contents = await lib.readBackup(keep);
    // «nofile» — без файлу (зламаний запис на старому комп'ютері): пропускаємо
    expect(await lib.planImport(contents)).toEqual({ total: 4, added: 1, newer: 1, same: 1, missing: 1, annotations: 0 });
    expect(await lib.importLibrary(contents)).toEqual({ added: 1, updated: 1, closet: false, settings: 1, annotations: 0 });

    const byUuid = new Map((await lib.db.books.toArray()).map((b) => [b.uuid, b]));
    expect([...byUuid.keys()].sort()).toEqual(['behind', 'fresh', 'kept', 'own']);
    expect(byUuid.get('kept')!.progress).toBe(90);
    expect(byUuid.get('behind')).toMatchObject({ progress: 5, lastRead: new Date('2026-11-10T00:00:00Z') });
    expect((await lib.db.bookData.get('fresh'))!.fileData.byteLength).toBe(3000);
    expect(await lib.db.closet.get('main')).toEqual(ownCloset);
    expect(localStorage.getItem('ovid_shelf_theme')).toBe('oak');
    expect(localStorage.getItem('ovid_wallpaper')).toBe('damask');
  });

  describe('free disk space while packing', () => {
    const GIB = 1024 * 1024 * 1024;
    const MIB = 1024 * 1024;

    async function failure(p: Promise<unknown>): Promise<{ code?: string; space?: { free: number; need: number; drive?: string } } | undefined> {
      try {
        await p;
      } catch (e) {
        return e as { code?: string; space?: { free: number; need: number; drive?: string } };
      }
      return undefined;
    }

    async function twoBooks() {
      const lib = await openFresh();
      await lib.db.books.add(bookRecord('a', '2026-11-20T10:00:00Z') as any);
      await lib.db.books.add(bookRecord('b', '2026-11-21T10:00:00Z') as any);
      await lib.db.bookData.put({ uuid: 'a', fileData: fileOf(3) });
      await lib.db.bookData.put({ uuid: 'b', fileData: fileOf(5, 5000) });
      return lib;
    }

    it('stops before reading any book when the disk is nearly full, and says how much is missing', async () => {
      const lib = await twoBooks();
      const progress: number[] = [];
      const err = await failure(lib.exportLibrary({ onProgress: (d) => progress.push(d), freeSpace: async () => ({ free: 300 * MIB, drive: 'C:' }) }));
      expect(err?.code).toBe('no-space');
      expect(err?.space).toEqual({ free: 300 * MIB, need: GIB, drive: 'C:' });
      expect(progress).toEqual([]);
    });

    it('wants room for the whole copy plus a gigabyte, and checks that once every book is in', async () => {
      const lib = await twoBooks();
      // для самого початку (гігабайт) місця вистачає, а для готової копії (3000 + 5000 байтів і заголовки) — ні
      const err = await failure(lib.exportLibrary({ freeSpace: async () => ({ free: GIB + 1000, drive: 'D:' }) }));
      expect(err?.code).toBe('no-space');
      expect(err?.space?.free).toBe(GIB + 1000);
      expect(err?.space?.drive).toBe('D:');
      expect(err!.space!.need - GIB).toBeGreaterThanOrEqual(8000);
      expect(err!.space!.need - GIB).toBeLessThan(9000);

      const ok = await lib.exportLibrary({ freeSpace: async () => ({ free: GIB + 20000 }) });
      expect(ok.books).toBe(2);
    });

    it('looks again while the books go in, not only at the two ends', async () => {
      const lib = await openFresh();
      await lib.db.books.add(bookRecord('big', '2026-11-20T10:00:00Z') as any);
      await lib.db.books.add(bookRecord('tail', '2026-11-21T10:00:00Z') as any);
      await lib.db.bookData.put({ uuid: 'big', fileData: new ArrayBuffer(65 * MIB) });
      await lib.db.bookData.put({ uuid: 'tail', fileData: fileOf(3) });
      let calls = 0;
      // перший раз місця вдосталь; після першої книжки (65 МБ — вже понад 64) воно «скінчилося»
      const err = await failure(
        lib.exportLibrary({
          freeSpace: async () => {
            calls++;
            return { free: calls === 1 ? 10 * GIB : GIB + 1 };
          },
        })
      );
      expect(err?.code).toBe('no-space');
      expect(err!.space!.need).toBeGreaterThan(GIB + 65 * MIB);
      expect(calls).toBe(2);
    });

    it('carries on when the free space cannot be found out', async () => {
      const lib = await twoBooks();
      for (const freeSpace of [async () => null, async () => ({ free: Number.NaN }), async () => Promise.reject(new Error('statfs'))]) {
        expect((await lib.exportLibrary({ freeSpace })).books).toBe(2);
      }
    });
  });

  it('refuses files that are not an Ovid backup, newer formats and damaged copies', async () => {
    const lib = await openFresh();
    expect(await codeOf(lib.readBackup(new Blob(['не архів'])))).toBe('not-backup');

    const plain = new ZipWriter();
    plain.add('photo.jpg', new Uint8Array(10));
    expect(await codeOf(lib.readBackup(plain.finish()))).toBe('not-backup');

    const newer = new ZipWriter();
    newer.add('library.json', JSON.stringify({ format: 'ovid-library', version: 2, createdAt: '', books: [], closet: null, settings: {} }));
    expect(await codeOf(lib.readBackup(newer.finish()))).toBe('newer');

    await lib.db.books.add(bookRecord('a', '2026-11-20T10:00:00Z') as any);
    await lib.db.bookData.put({ uuid: 'a', fileData: fileOf(3) });
    const bytes = new Uint8Array(await readBlobBytes((await lib.exportLibrary()).blob));
    const at = bytes.length - 22 - 60; // десь у library.json перед центральним каталогом
    bytes[at - 200] ^= 0x55;
    expect(await codeOf(lib.readBackup(new Blob([bytes])))).toBe('corrupt');
  });
});
