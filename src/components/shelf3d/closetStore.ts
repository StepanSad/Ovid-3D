// Збереження шафи в IndexedDB і одноразовий перенос зі старої сітки відсіків.
import { db, type ClosetRecord } from '../../db';
import { migrateFromBays, type BookMove, type ClosetState } from './closet';

const CLOSET_ID = 'main';

function toState(rec: ClosetRecord): ClosetState {
  return {
    left: rec.left,
    right: rec.right,
    rows: rec.rows,
    dividers: (rec.dividers ?? []).map((d) => ({ id: d.id, row: d.row, x: d.x })),
    labels: { ...(rec.labels ?? {}) },
    nextId: rec.nextId,
  };
}

async function applyMoves(moves: BookMove[]): Promise<void> {
  for (const m of moves) {
    const rec = await db.books.where('uuid').equals(m.uuid).first();
    if (rec?.id !== undefined) {
      await db.books.update(rec.id, { shelf_row: m.row, shelf_col: m.sectionId, shelf_position: m.position });
    }
  }
}

/**
 * Шафа з бази. Якщо її ще немає (оновлення зі старої версії або перший запуск), переносимо позиції
 * книжок зі старої сітки відсіків — разом із записом шафи, в одній транзакції.
 */
export async function loadOrMigrateCloset(): Promise<ClosetState> {
  const existing = await db.closet.get(CLOSET_ID);
  if (existing) return toState(existing);
  return db.transaction('rw', db.books, db.closet, async () => {
    const again = await db.closet.get(CLOSET_ID);
    if (again) return toState(again);
    const records = await db.books.toArray();
    const { closet, moves } = migrateFromBays(records);
    await applyMoves(moves);
    await db.closet.put({ id: CLOSET_ID, ...closet });
    return closet;
  });
}

/** Нова форма шафи разом із переміщеннями книжок (перегородки переносять книжки між секціями). */
export async function saveClosetChange(closet: ClosetState, moves: BookMove[] = []): Promise<void> {
  await db.transaction('rw', db.books, db.closet, async () => {
    await applyMoves(moves);
    await db.closet.put({ id: CLOSET_ID, ...closet });
  });
}
