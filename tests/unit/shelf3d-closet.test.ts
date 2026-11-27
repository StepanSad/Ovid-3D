import { describe, expect, it } from 'vitest';
import {
  BOARD_T,
  DEFAULT_CLOSET,
  FLOOR_Y,
  MIN_INNER_W,
  PARTITION_T,
  PLINTH_H,
  SECTION_PAD,
  applyStretch,
  caseTopY,
  findSpotForNewBook,
  labelKey,
  layoutCloset,
  migrateFromBays,
  planAddDivider,
  planRemoveDivider,
  resolveClosetDrop,
  rowCenterY,
  rowsForTopY,
  sectionsOfRow,
  stretchLimits,
  type ClosetBook,
  type ClosetState,
} from '../../src/components/shelf3d/closet';
import { BOOK_GAP, BOOK_HEIGHT, ROW_HEIGHT, spineWidth } from '../../src/components/shelf3d/layout';

const W = spineWidth(undefined);

function closet(partial: Partial<ClosetState> = {}): ClosetState {
  return { ...DEFAULT_CLOSET, dividers: [], labels: {}, ...partial };
}

function books(n: number, row = 0, sectionId = 0, prefix = 'b'): ClosetBook[] {
  return Array.from({ length: n }, (_, i) => ({ uuid: `${prefix}${i}`, shelf_row: row, shelf_col: sectionId, shelf_position: i }));
}

describe('closet geometry', () => {
  it('stands on the floor: bottom row just above the plinth, more shelves grow upward', () => {
    expect(rowCenterY(0)).toBeCloseTo(FLOOR_Y + PLINTH_H + BOARD_T + BOOK_HEIGHT / 2);
    expect(rowCenterY(3) - rowCenterY(2)).toBeCloseTo(ROW_HEIGHT);
    expect(caseTopY(5)).toBeGreaterThan(caseTopY(4));
    // a 5-shelf closet keeps the old 5-row wall where it was (rows centred around y = 0)
    expect(rowCenterY(2)).toBeCloseTo(0, 5);
  });

  it('maps the top edge back to a number of shelves', () => {
    for (const rows of [1, 4, 7]) expect(rowsForTopY(caseTopY(rows) - BOARD_T)).toBe(rows);
  });
});

describe('layoutCloset', () => {
  it('packs books tightly from the left wall of a wide shelf', () => {
    const l = layoutCloset(books(3), new Map(), closet());
    expect(l.rows).toBe(4);
    const xs = l.placements.map((p) => p.x);
    expect(xs[0]).toBeCloseTo(DEFAULT_CLOSET.left + SECTION_PAD + W / 2);
    expect(xs[1] - xs[0]).toBeCloseTo(W + BOOK_GAP);
    expect(l.placements.every((p) => p.y === rowCenterY(0))).toBe(true);
    // one section per shelf, spanning the whole width
    expect(sectionsOfRow(l, 0)).toHaveLength(1);
    expect(sectionsOfRow(l, 0)[0].end).toBe(DEFAULT_CLOSET.right);
  });

  it('splits a shelf into sections at user partitions; books keep to their own section', () => {
    const c = closet({ dividers: [{ id: 5, row: 1, x: 0 }], nextId: 6 });
    const l = layoutCloset([...books(2, 1, 0, 'a'), ...books(2, 1, 5, 'z')], new Map(), c);
    const [first, second] = sectionsOfRow(l, 1);
    expect(first.end).toBeCloseTo(-PARTITION_T / 2);
    expect(second.start).toBeCloseTo(PARTITION_T / 2);
    expect(second.books.map((b) => b.uuid)).toEqual(['z0', 'z1']);
    expect(second.books[0].x).toBeCloseTo(PARTITION_T / 2 + SECTION_PAD + W / 2);
    expect(l.partitions).toEqual([expect.objectContaining({ id: 5, row: 1, x: 0 })]);
  });

  it('never hides or overlaps books: a full section pushes its partition, the closet widens', () => {
    const c = closet({ left: 0, right: 2, dividers: [{ id: 1, row: 0, x: 0.3 }], nextId: 2 });
    const l = layoutCloset([...books(10, 0, 0), ...books(10, 0, 1, 'r')], new Map(), c);
    const [a, b] = sectionsOfRow(l, 0);
    expect(a.contentEnd).toBeLessThanOrEqual(a.end);
    expect(b.contentEnd).toBeLessThanOrEqual(b.end);
    expect(l.right).toBeGreaterThan(2);
    expect(l.effective.dividers[0].x).toBeGreaterThan(0.3);
  });

  it('keeps books whose section or row is unknown (grows rows, falls back to the first section)', () => {
    const l = layoutCloset([{ uuid: 'lost', shelf_row: 6, shelf_col: 99, shelf_position: 0 }], new Map(), closet());
    expect(l.rows).toBe(7);
    expect(l.placements[0]).toMatchObject({ uuid: 'lost', row: 6, sectionId: 0 });
  });

  it('offers an upload spot after the last book of every section with room', () => {
    const l = layoutCloset(books(2), new Map(), closet({ rows: 2 }));
    expect(l.uploadTargets.map((t) => t.row).sort()).toEqual([0, 1]);
    const t = l.uploadTargets.find((u) => u.row === 0)!;
    expect(t.x).toBeGreaterThan(l.placements[1].x);
  });

  it('gives every section a plaque centred on it; texts come from the labels', () => {
    const c = closet({ dividers: [{ id: 2, row: 0, x: 0 }], labels: { [labelKey(0, 2)]: ' Фентезі ', [labelKey(3, 0)]: '' }, nextId: 3 });
    const l = layoutCloset([], new Map(), c);
    const plaque = l.plaques.find((p) => p.key === labelKey(0, 2))!;
    expect(plaque.text).toBe('Фентезі');
    expect(plaque.x).toBeCloseTo((PARTITION_T / 2 + DEFAULT_CLOSET.right) / 2);
    expect(l.effective.labels).toEqual({ [labelKey(0, 2)]: 'Фентезі' });
  });
});

describe('partitions', () => {
  it('adds a partition after the book whose right half was held; books on the right move into the new section', () => {
    const l = layoutCloset(books(4), new Map(), closet());
    const b1 = l.placements[1];
    const res = planAddDivider(l, 0, b1.x + b1.width * 0.2);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.moves.map((m) => m.uuid)).toEqual(['b2', 'b3']);
    expect(res.moves.every((m) => m.sectionId === res.closet.dividers[0].id)).toBe(true);
    expect(res.closet.nextId).toBe(res.closet.dividers[0].id + 1);
    // the partition sits snug after book 1
    expect(res.closet.dividers[0].x).toBeCloseTo(b1.x + b1.width / 2 + SECTION_PAD + PARTITION_T / 2, 3);
  });

  it('adds a partition right where an empty spot of the shelf was held', () => {
    const l = layoutCloset(books(1), new Map(), closet());
    const res = planAddDivider(l, 0, 1);
    expect(res.ok && res.closet.dividers[0].x).toBeCloseTo(1);
  });

  it('refuses a partition before the first book, on a partition or with no room for the books', () => {
    const l = layoutCloset(books(3), new Map(), closet());
    expect(planAddDivider(l, 0, l.placements[0].x - 0.05)).toEqual({ ok: false, reason: 'edge' });

    const withDiv = layoutCloset([], new Map(), closet({ dividers: [{ id: 1, row: 0, x: 0 }], nextId: 2 }));
    expect(planAddDivider(withDiv, 0, 0.01)).toEqual({ ok: false, reason: 'on-divider' });

    // six books just fit into the narrowest closet; a partition in the middle would push three of them out
    const squeezed = layoutCloset(books(6), new Map(), closet({ left: 0, right: MIN_INNER_W }));
    expect(squeezed.right).toBe(MIN_INNER_W);
    expect(planAddDivider(squeezed, 0, squeezed.placements[2].x + 0.01)).toEqual({ ok: false, reason: 'no-room' });
  });

  it('removing a partition appends the right section to the left one and keeps a label', () => {
    const c = closet({ dividers: [{ id: 3, row: 0, x: 0 }], labels: { [labelKey(0, 3)]: 'Класика' }, nextId: 4 });
    const l = layoutCloset([...books(2, 0, 0, 'a'), ...books(2, 0, 3, 'z')], new Map(), c);
    const res = planRemoveDivider(l, 3);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.closet.dividers).toEqual([]);
    expect(res.moves).toEqual([
      { uuid: 'z0', row: 0, sectionId: 0, position: 2 },
      { uuid: 'z1', row: 0, sectionId: 0, position: 3 },
    ]);
    expect(res.closet.labels).toEqual({ [labelKey(0, 0)]: 'Класика' });
  });
});

describe('stretching', () => {
  it('cannot shrink past books or partitions, snaps to the step and keeps the other side still', () => {
    const c = closet({ dividers: [{ id: 1, row: 1, x: 1.5 }], nextId: 2 });
    const l = layoutCloset(books(5), new Map(), c);
    const lim = stretchLimits(l);
    expect(lim.rightMin).toBeGreaterThan(1.5);
    expect(applyStretch(l, 'right', -100).right).toBeCloseTo(lim.rightMin);
    const wider = applyStretch(l, 'right', 9.02);
    expect(wider.right).toBeCloseTo(9);
    expect(wider.left).toBe(l.effective.left);
    expect(wider.dividers).toEqual(l.effective.dividers);

    expect(applyStretch(l, 'left', 100).left).toBeCloseTo(lim.leftMax);
    // the books on shelf 0 would allow more; the partition on the empty shelf 1 stops the left wall first
    const books0 = l.placements;
    const used0 = books0[4].x + books0[4].width / 2 - l.left + SECTION_PAD;
    expect(l.right - used0).toBeGreaterThan(lim.leftMax);
    expect(lim.leftMax).toBeCloseTo(1.5 - PARTITION_T / 2 - 0.02, 3);
  });

  it('adds shelves on top and removes only empty ones, dropping their partitions and labels', () => {
    const c = closet({ rows: 5, dividers: [{ id: 1, row: 4, x: 0 }], labels: { [labelKey(4, 0)]: 'Top', [labelKey(0, 0)]: 'Bottom' }, nextId: 2 });
    const l = layoutCloset(books(1, 2), new Map(), c);
    expect(applyStretch(l, 'top', 9).rows).toBe(9);
    const shrunk = applyStretch(l, 'top', 1);
    expect(shrunk.rows).toBe(3);
    expect(shrunk.dividers).toEqual([]);
    expect(shrunk.labels).toEqual({ [labelKey(0, 0)]: 'Bottom' });
  });
});

describe('dragging books', () => {
  it('resolves the shelf, section and insert position; a full foreign section refuses the book', () => {
    const c = closet({ left: 0, right: 3, dividers: [{ id: 1, row: 0, x: 0.6 }], nextId: 2 });
    const l = layoutCloset([...books(2, 0, 0, 'a'), ...books(2, 0, 1, 'z'), ...books(1, 2, 0, 'top')], new Map(), c);
    const z1 = l.placements.find((p) => p.uuid === 'z1')!;
    const t = resolveClosetDrop(z1.x - 0.01, rowCenterY(0), l, 'top0');
    expect(t).toMatchObject({ row: 0, sectionId: 1, insertIndex: 1 });
    expect(resolveClosetDrop(0.1, rowCenterY(0), l, 'top0')).toBeNull(); // the narrow first section is full
    expect(resolveClosetDrop(0.1, rowCenterY(0), l, 'a1')).toMatchObject({ sectionId: 0 }); // reorder inside own section
    expect(resolveClosetDrop(50, rowCenterY(0), l, 'a1')).toBeNull();
  });

  it('finds a free spot for a new book from the top shelf down', () => {
    const l = layoutCloset(books(3, 3), new Map(), closet());
    expect(findSpotForNewBook(l)).toEqual({ row: 3, sectionId: 0 });
  });
});

describe('migrateFromBays', () => {
  it('turns the old 3×3 grid with its empty ring into wide shelves of the same size', () => {
    const old = [
      { uuid: 'a', shelf_row: 0, shelf_col: 0, shelf_position: 0 },
      { uuid: 'b', shelf_row: 0, shelf_col: 0, shelf_position: 1 },
      { uuid: 'c', shelf_row: 0, shelf_col: 2, shelf_position: 0 },
      { uuid: 'd', shelf_row: 2, shelf_col: 1, shelf_position: 0 },
    ];
    const { closet: c, moves } = migrateFromBays(old);
    expect(c.rows).toBe(5);
    expect(c.right - c.left).toBeCloseTo(5 * 2.35 + 4 * 0.11, 2);
    // old top content row → new row 3 (rows counted from the bottom, the ring stays empty)
    expect(moves.filter((m) => m.row === 3).map((m) => m.uuid)).toEqual(['a', 'b', 'c']);
    expect(moves.find((m) => m.uuid === 'd')).toMatchObject({ row: 1, sectionId: 0, position: 0 });
    // a and b lean on the left wall; c stays in its own section behind a partition
    expect(moves.find((m) => m.uuid === 'a')).toMatchObject({ sectionId: 0, position: 0 });
    expect(c.dividers).toHaveLength(1);
    expect(moves.find((m) => m.uuid === 'c')!.sectionId).toBe(c.dividers[0].id);

    const l = layoutCloset(
      old.map((b) => ({ ...b, ...(() => { const m = moves.find((x) => x.uuid === b.uuid)!; return { shelf_row: m.row, shelf_col: m.sectionId, shelf_position: m.position }; })() })),
      new Map(),
      c
    );
    // the separated group keeps its old x: it starts where the old bay began
    const cPlaced = l.placements.find((p) => p.uuid === 'c')!;
    const oldBayLeft = c.dividers[0].x + 0.055;
    expect(cPlaced.x - cPlaced.width / 2).toBeCloseTo(oldBayLeft, 1);
  });

  it('gives an empty library the default closet', () => {
    expect(migrateFromBays([]).closet).toEqual(DEFAULT_CLOSET);
  });
});
