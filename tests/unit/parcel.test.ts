import 'fake-indexeddb/auto';
import Dexie from 'dexie';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const DB_NAME = 'OvidDesktopDB';

async function openFresh() {
  vi.resetModules();
  const dbMod = await import('../../src/db');
  await dbMod.db.open();
  const backup = await import('../../src/backup/libraryBackup');
  const parcel = await import('../../src/backup/parcel');
  return { ...dbMod, ...backup, ...parcel };
}

/** Комп'ютер друга: інша база */
async function wipe(db: Dexie) {
  db.close();
  await Dexie.delete(DB_NAME);
  localStorage.clear();
}

const fileOf = (seed: number, size = 3000) => new Uint8Array(size).map((_, i) => (i * seed) & 0xff).buffer;

const bookRecord = (uuid: string, extra: Record<string, unknown> = {}) => ({
  uuid,
  title: `Книжка ${uuid}`,
  author: 'Автор',
  coverUrl: 'data:image/png;base64,AAAA',
  spineUrl: 'data:image/png;base64,SPINE',
  spineColor: '#162238',
  edgeColor: '#aa3311',
  spineRatio: 0.2,
  pageCount: 300,
  progress: 37,
  lastRead: new Date('2026-11-20T10:00:00Z'),
  bookmarks: [{ id: 'm1', page: 40, color: '#c8553d', anchor: 'початок', createdAt: 5 }],
  hideBookmarkTabs: true,
  shelf_row: 2,
  shelf_col: 3,
  shelf_position: 1,
  ...extra,
});

const marker = (id: string, bookUuid: string) => ({
  id,
  bookUuid,
  kind: 'highlight' as const,
  color: '#ffd54a',
  page: 3,
  start: 10,
  end: 20,
  quote: 'щось там',
  createdAt: 1,
});

beforeEach(async () => {
  localStorage.clear();
  await Dexie.delete(DB_NAME);
});

afterEach(async () => {
  vi.resetModules();
  await Dexie.delete(DB_NAME);
  localStorage.clear();
});

async function packTwo(withNotes: boolean) {
  const lib = await openFresh();
  await lib.db.books.add(bookRecord('a') as any);
  await lib.db.books.add(bookRecord('b', { title: 'Друга' }) as any);
  await lib.db.books.add(bookRecord('c', { title: 'Не в посилці' }) as any);
  for (const [uuid, seed] of [['a', 3], ['b', 5], ['c', 7]] as const) await lib.db.bookData.put({ uuid, fileData: fileOf(seed) });
  await lib.db.annotations.bulkPut([marker('n1', 'a'), marker('n2', 'c')]);
  localStorage.setItem('ovid_shelf_theme', 'steel');
  const out = await lib.exportParcel(['b', 'a', 'missing'], { to: 'Оля', withNotes, app: '1.4.0' });
  return { lib, out };
}

describe('book parcel', () => {
  it('packs only the chosen books, in the order they went in, with the addressee', async () => {
    const { lib, out } = await packTwo(false);
    expect(out.books).toBe(2);
    const contents = await lib.readBackup(out.blob);
    expect(contents.library.books.map((b) => b.uuid)).toEqual(['b', 'a']);
    expect(contents.library.parcel).toEqual({ to: 'Оля', withNotes: false });
    // посилка — не копія: ні шафи, ні налаштувань
    expect(contents.library.closet).toBeNull();
    expect(contents.library.settings).toEqual({});
  });

  it('carries the stamps stuck on the box — the friend gets the box as it was', async () => {
    const lib = await openFresh();
    await lib.db.books.add(bookRecord('a') as any);
    await lib.db.bookData.put({ uuid: 'a', fileData: fileOf(3) });
    const stamps = [
      { id: 'book', face: 'front' as const, u: 0.86, v: 0.56, rot: -0.07 },
      { id: 'isle', face: 'left' as const, u: 0.4, v: 0.5, rot: 0.26 },
    ];
    const out = await lib.exportParcel(['a'], { to: 'Оля', withNotes: false, stamps });
    const { library } = await lib.readBackup(out.blob);
    expect(library.parcel).toEqual({ to: 'Оля', withNotes: false, stamps });
  });

  it('by default sends clean books: the look stays, the reading place, bookmarks, notes and shelf spot do not', async () => {
    const { lib, out } = await packTwo(false);
    const { library } = await lib.readBackup(out.blob);
    const a = library.books.find((b) => b.uuid === 'a')!;
    expect(a).toMatchObject({ title: 'Книжка a', coverUrl: 'data:image/png;base64,AAAA', spineColor: '#162238', edgeColor: '#aa3311', spineRatio: 0.2 });
    expect(a.progress).toBe(0);
    expect(a.bookmarks).toBeUndefined();
    expect(a.hideBookmarkTabs).toBeUndefined();
    expect(a).not.toHaveProperty('shelf_row');
    expect(a).not.toHaveProperty('shelf_col');
    expect(new Date(a.lastRead).getTime()).toBe(0);
    expect(library.annotations).toEqual([]);
  });

  it('can carry my notes and bookmarks too — then it works as moving to another computer', async () => {
    const { lib, out } = await packTwo(true);
    const { library } = await lib.readBackup(out.blob);
    const a = library.books.find((b) => b.uuid === 'a')!;
    expect(a.progress).toBe(37);
    expect(a.bookmarks).toHaveLength(1);
    expect(a.lastRead).toBe('2026-11-20T10:00:00.000Z');
    // лише нотатки книжок із посилки
    expect(library.annotations?.map((n) => n.id)).toEqual(['n1']);
  });

  it('lands on a friend’s shelf as new, unread books and never overwrites what they already have', async () => {
    const { lib, out } = await packTwo(false);
    const blob = out.blob;
    await wipe(lib.db);
    const friend = await openFresh();
    // у друга вже є «b», і він її читає
    await friend.db.books.add(bookRecord('b', { progress: 80, lastRead: new Date('2026-11-25T10:00:00Z'), shelf_row: 0, shelf_col: 0 }) as any);
    await friend.db.bookData.put({ uuid: 'b', fileData: fileOf(9) });
    const contents = await friend.readBackup(blob);
    const plan = await friend.planImport(contents);
    expect(plan).toMatchObject({ total: 2, added: 1, same: 1, newer: 0 });
    const result = await friend.importLibrary(contents);
    expect(result).toMatchObject({ added: 1, updated: 0, closet: false, settings: 0, annotations: 0 });
    const a = await friend.db.books.where('uuid').equals('a').first();
    expect(a?.progress).toBe(0);
    // «давно читана» — стрічка-ляссе лишається на книжці, яку друг читає
    expect(a?.lastRead.getTime()).toBe(0);
    const b = await friend.db.books.where('uuid').equals('b').first();
    expect(b?.progress).toBe(80);
    expect(new Uint8Array((await friend.db.bookData.get('a'))!.fileData)).toEqual(new Uint8Array(fileOf(3)));
    expect(localStorage.getItem('ovid_shelf_theme')).toBeNull();
  });

  it('names the file after the addressee, without characters a file name cannot hold', async () => {
    const lib = await openFresh();
    expect(lib.parcelFileName('Посилка', 'Оля')).toBe('Посилка — Оля.ovd');
    expect(lib.parcelFileName('Parcel', '  Sam / Jo: "work"?  ')).toBe('Parcel — Sam Jo work.ovd');
    expect(lib.parcelFileName('Посилка', '   ')).toBe('Посилка.ovd');
    expect(lib.parcelFileName('Посилка', 'Тарас...')).toBe('Посилка — Тарас.ovd');
    expect(lib.addresseeForFile('а'.repeat(90))).toHaveLength(60);
  });
});
