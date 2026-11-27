import 'fake-indexeddb/auto';
import Dexie from 'dexie';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const DB_NAME = 'OvidDesktopDB';

async function seedV2(records: any[]) {
  const old = new Dexie(DB_NAME);
  old.version(1).stores({ books: '++id, uuid, title, progress, lastRead, shelf_row, shelf_col' });
  old.version(2).stores({ books: '++id, uuid, title, progress, lastRead, shelf_row, shelf_col', bookData: 'uuid' });
  await old.open();
  await old.table('books').bulkAdd(records);
  old.close();
}

async function openFresh() {
  vi.resetModules();
  const dbMod = await import('../../src/db');
  await dbMod.db.open();
  const store = await import('../../src/components/shelf3d/closetStore');
  return { ...dbMod, ...store };
}

const book = (uuid: string, shelf_row: number, shelf_col: number, shelf_position: number) => ({
  uuid,
  title: uuid,
  author: 'a',
  progress: 0,
  lastRead: new Date(),
  shelf_row,
  shelf_col,
  shelf_position,
});

beforeEach(async () => {
  localStorage.clear();
  await Dexie.delete(DB_NAME);
});

afterEach(async () => {
  vi.resetModules();
  await Dexie.delete(DB_NAME);
});

describe('closet store', () => {
  it('moves an old library onto wide shelves once, together with the closet record', async () => {
    await seedV2([book('a', 0, 0, 0), book('b', 0, 2, 0), book('c', 2, 1, 0)]);
    const { db, loadOrMigrateCloset } = await openFresh();

    const closet = await loadOrMigrateCloset();
    expect(closet.rows).toBe(5);
    expect(closet.dividers).toHaveLength(1);

    const byUuid = new Map((await db.books.toArray()).map((b) => [b.uuid, b]));
    expect(byUuid.get('a')).toMatchObject({ shelf_row: 3, shelf_col: 0, shelf_position: 0 });
    expect(byUuid.get('b')).toMatchObject({ shelf_row: 3, shelf_col: closet.dividers[0].id, shelf_position: 0 });
    expect(byUuid.get('c')).toMatchObject({ shelf_row: 1, shelf_col: 0 });

    // the second start reads the saved closet and leaves the books alone
    await db.books.update(byUuid.get('c')!.id!, { shelf_position: 7 });
    const again = await loadOrMigrateCloset();
    expect(again).toEqual(closet);
    expect((await db.books.where('uuid').equals('c').first())!.shelf_position).toBe(7);
  });

  it('a fresh install gets the default closet', async () => {
    const { db, loadOrMigrateCloset } = await openFresh();
    const closet = await loadOrMigrateCloset();
    expect(closet.rows).toBe(4);
    expect(await db.closet.count()).toBe(1);
  });

  it('saves a new closet shape together with the book moves', async () => {
    await seedV2([book('a', 0, 0, 0)]);
    const { db, loadOrMigrateCloset, saveClosetChange } = await openFresh();
    const closet = await loadOrMigrateCloset();
    await saveClosetChange({ ...closet, right: closet.right + 2, labels: { '3:0': 'Поезія' } }, [
      { uuid: 'a', row: 2, sectionId: 0, position: 4 },
    ]);
    const saved = await loadOrMigrateCloset();
    expect(saved.right).toBeCloseTo(closet.right + 2);
    expect(saved.labels).toEqual({ '3:0': 'Поезія' });
    expect(await db.books.where('uuid').equals('a').first()).toMatchObject({ shelf_row: 2, shelf_position: 4 });
  });
});
