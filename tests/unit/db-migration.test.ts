import 'fake-indexeddb/auto';
import Dexie from 'dexie';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const DB_NAME = 'OvidDesktopDB';
const V1 = '++id, uuid, title, progress, lastRead, shelf_row, shelf_col';

const bytes = (n: number) => new Uint8Array(n).fill(7).buffer;
const epubPages = [{ items: [{ type: 'text', lines: ['hello'] }], v: 3 }];
const pdfPages = [{ items: [{ type: 'image', dataUrl: 'data:x', fullBleed: true }], v: 10 }];

async function seedV1(records: any[]) {
  const old = new Dexie(DB_NAME);
  old.version(1).stores({ books: V1 });
  await old.open();
  await old.table('books').bulkAdd(records);
  old.close();
}

const base = (uuid: string, extra: any) => ({
  uuid,
  title: uuid,
  author: 'a',
  progress: 0,
  lastRead: new Date(),
  ...extra,
});

async function openFresh() {
  vi.resetModules();
  const mod = await import('../../src/db');
  await mod.db.open();
  return mod;
}

beforeEach(async () => {
  localStorage.clear();
  await Dexie.delete(DB_NAME);
});

afterEach(async () => {
  vi.resetModules();
  await Dexie.delete(DB_NAME);
});

describe('db v1 → v2 migration', () => {
  it('moves heavy fields out of books and keeps the EPUB cache', async () => {
    await seedV1([
      base('epub', { fileData: bytes(100), parsedPages: epubPages, toc: [{ id: '1', label: 'x', href: 'x', spineIndex: 0 }] }),
    ]);
    const { db, loadBookWithData } = await openFresh();

    const light: any = await db.books.where('uuid').equals('epub').first();
    expect(light.fileData).toBeUndefined();
    expect(light.parsedPages).toBeUndefined();
    expect(light.toc).toBeUndefined();

    const full = await loadBookWithData(light);
    expect(full.fileData!.byteLength).toBe(100);
    expect(full.parsedPages).toEqual(epubPages);
    expect(full.toc).toHaveLength(1);
  });

  it('drops the PDF page cache (huge, rebuilt on open) but keeps the file', async () => {
    await seedV1([base('pdf', { fileData: bytes(50), parsedPages: pdfPages, toc: [] })]);
    const { db } = await openFresh();

    const data = await db.bookData.get('pdf');
    expect(data!.fileData.byteLength).toBe(50);
    expect(data!.parsedPages).toBeUndefined();
    expect(data!.toc).toBeUndefined();
  });

  it('keeps ids and other light fields', async () => {
    await seedV1([base('a', { fileData: bytes(1), shelf_row: 2, shelf_col: 3 }), base('b', { fileData: bytes(1) })]);
    const { db } = await openFresh();
    const all = await db.books.toArray();
    expect(all.map((b) => b.uuid).sort()).toEqual(['a', 'b']);
    const a = all.find((b) => b.uuid === 'a')!;
    expect(a.shelf_row).toBe(2);
    expect(a.shelf_col).toBe(3);
    expect(typeof a.id).toBe('number');
  });

  it('deletes a record that crashed the previous attempt instead of reading it again', async () => {
    await seedV1([base('good', { fileData: bytes(1) }), base('poison', { fileData: bytes(1) })]);
    const old = new Dexie(DB_NAME);
    old.version(1).stores({ books: V1 });
    await old.open();
    const poisonKey = (await old.table('books').where('uuid').equals('poison').first()).id;
    old.close();
    localStorage.setItem('ovid-migrating-key', String(poisonKey));

    const { db, MIGRATION_POISON_KEY } = await openFresh();
    const uuids = (await db.books.toArray()).map((b) => b.uuid);
    expect(uuids).toEqual(['good']);
    expect(localStorage.getItem(MIGRATION_POISON_KEY)).toBeNull();
  });

  it('a fresh install has both tables and no leftover marker', async () => {
    const { db } = await openFresh();
    expect(await db.books.count()).toBe(0);
    expect(await db.bookData.count()).toBe(0);
    expect(localStorage.getItem('ovid-migrating-key')).toBeNull();
  });
});
