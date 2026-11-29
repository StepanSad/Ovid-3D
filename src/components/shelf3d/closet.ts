// Модель шафи з широкими полицями. Чиста математика без three.js — щоб усе тестувалося.
//
// Шафа — ряди полиць (рахуємо знизу: 0 — нижня полиця, тож нові полиці додаються зверху й не
// перенумеровують старі). Кожна полиця — суцільна дошка між бічними стінками. Перегородки ставить
// користувач; вони мають абсолютну координату x, тож розтягування шафи їх не зсуває. Секція — відрізок
// полиці від бічної стінки чи перегородки до наступної; книжки в секції стоять щільно від лівого краю.
//
// Книжка зберігає ряд (shelf_row), секцію (shelf_col = id лівої межі секції: 0 — бічна стінка,
// інакше id перегородки) і порядок у секції (shelf_position).

import {
  BAY_INNER,
  BOOK_GAP,
  BOOK_HEIGHT,
  DEFAULT_SPINE_RATIO,
  DIVIDER_T,
  MAX_CONTENT_COLS,
  ROW_HEIGHT,
  UPLOAD_PLACEHOLDER_WIDTH,
  layoutBooks,
  spineWidth,
} from './layout';

/** Товщина бічних стінок. */
export const SIDE_T = 0.18;
/** Товщина перегородки. */
export const PARTITION_T = 0.07;
/** Товщина дошки полиці. */
export const BOARD_T = 0.09;
/** Простір над книжками у верхньому ряду (до кришки). */
export const HEADROOM = 0.18;
/** Цоколь під нижньою дошкою. */
export const PLINTH_H = 0.2;
/** Рівень підлоги. Шафа на 5 полиць стоїть там, де стояла колишня стіна з 5 рядів. */
export const FLOOR_Y = -3.31;
/** Зазор між книжкою та стінкою чи перегородкою. */
export const SECTION_PAD = 0.012;
export const MIN_INNER_W = 1.2;
export const MAX_INNER_W = 80;
export const MAX_ROWS = 16;
/** Крок, з яким рухається бічна стінка під час розтягування. */
export const STRETCH_STEP = 0.05;
/** Найвужча секція, яку лишає нова перегородка праворуч від себе. */
export const MIN_NEW_SECTION = 0.12;

export interface ClosetDivider {
  id: number;
  row: number;
  /** Центр перегородки у світових координатах. */
  x: number;
}

export interface ClosetState {
  /** Внутрішній лівий край (поверхня лівої стінки), світові координати. */
  left: number;
  /** Внутрішній правий край. */
  right: number;
  rows: number;
  dividers: ClosetDivider[];
  /** Підписи секцій: ключ `${row}:${sectionId}`. */
  labels: Record<string, string>;
  nextId: number;
}

export const DEFAULT_CLOSET: ClosetState = {
  left: -3.7,
  right: 3.7,
  rows: 4,
  dividers: [],
  labels: {},
  nextId: 1,
};

export function labelKey(row: number, sectionId: number): string {
  return `${row}:${sectionId}`;
}

/** Центр книжок ряду по вертикалі. */
export function rowCenterY(row: number): number {
  return FLOOR_Y + PLINTH_H + BOARD_T + BOOK_HEIGHT / 2 + row * ROW_HEIGHT;
}

/** Верх дошки, на якій стоять книжки ряду. */
export function rowFloorY(row: number): number {
  return rowCenterY(row) - BOOK_HEIGHT / 2;
}

/** Нижня поверхня кришки шафи. */
export function capUnderY(rows: number): number {
  return rowCenterY(Math.max(1, rows) - 1) + BOOK_HEIGHT / 2 + HEADROOM;
}

export function caseTopY(rows: number): number {
  return capUnderY(rows) + BOARD_T;
}

/** Вільна висота ряду від дошки до наступної дошки (або до кришки). */
export function rowClearHeight(row: number, rows: number): number {
  return row < rows - 1 ? ROW_HEIGHT - BOARD_T : BOOK_HEIGHT + HEADROOM;
}

export interface ClosetBook {
  uuid: string;
  shelf_row?: number | null;
  shelf_col?: number | null;
  shelf_position?: number | null;
}

export interface BookMove {
  uuid: string;
  row: number;
  sectionId: number;
  position: number;
}

export interface ClosetPlacement {
  uuid: string;
  x: number;
  y: number;
  width: number;
  row: number;
  sectionId: number;
}

export interface ClosetSection {
  row: number;
  id: number;
  start: number;
  end: number;
  /** Книжки зліва направо. */
  books: ClosetPlacement[];
  /** Правий край останньої книжки (або start, якщо секція порожня). */
  contentEnd: number;
  label: string;
}

export interface ClosetPartition {
  id: number;
  row: number;
  x: number;
  /** Центр по вертикалі та висота (від дошки до дошки). */
  y: number;
  height: number;
}

export interface ClosetPlaque {
  key: string;
  row: number;
  sectionId: number;
  text: string;
  /** Центр таблички. */
  x: number;
  y: number;
  maxWidth: number;
}

export interface ClosetUploadTarget {
  row: number;
  sectionId: number;
  x: number;
  y: number;
  width: number;
  hitX: number;
  hitWidth: number;
}

export interface ClosetLayout {
  left: number;
  right: number;
  rows: number;
  /** Усі секції: ряди знизу вгору, у ряду — зліва направо. */
  sections: ClosetSection[];
  placements: ClosetPlacement[];
  partitions: ClosetPartition[];
  plaques: ClosetPlaque[];
  uploadTargets: ClosetUploadTarget[];
  /** Центри рядів, індекс — номер ряду (0 — нижній). */
  rowCenters: number[];
  caseTop: number;
  caseBottom: number;
  outerLeft: number;
  outerRight: number;
  /** Межі книжок (для першого кадру камери); null, якщо книжок немає. */
  content: { minX: number; maxX: number; minY: number; maxY: number } | null;
  /**
   * Стан, який справді намальовано. Якщо книжки не влазять (наприклад, змінили товщину корінця),
   * перегородки та права стінка відсуваються — книжки ніколи не ховаються й не перекриваються.
   */
  effective: ClosetState;
}

function finite(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

function round3(v: number): number {
  return Math.round(v * 1000) / 1000;
}

function sumWidths(books: { width: number }[]): number {
  if (books.length === 0) return 0;
  let s = 0;
  for (const b of books) s += b.width;
  return s + (books.length - 1) * BOOK_GAP;
}

/** Скільки місця займають книжки в секції разом із зазорами біля обох країв. */
function usedWidth(books: { width: number }[]): number {
  return books.length === 0 ? 0 : SECTION_PAD * 2 + sumWidths(books);
}

export function layoutCloset(
  books: ClosetBook[],
  ratios: Map<string, number>,
  closet: ClosetState
): ClosetLayout {
  const maxBookRow = books.reduce((m, b) => (finite(b.shelf_row) && b.shelf_row >= 0 ? Math.max(m, Math.floor(b.shelf_row)) : m), -1);
  const rows = Math.max(1, Math.floor(finite(closet.rows) ? closet.rows : 1), maxBookRow + 1);
  const left = finite(closet.left) ? closet.left : DEFAULT_CLOSET.left;
  let right = Math.max(finite(closet.right) ? closet.right : DEFAULT_CLOSET.right, left + MIN_INNER_W);

  // Перегородки по рядах, відсортовані за x. Перегородки поза рядами шафи відкидаємо.
  const dividersByRow = new Map<number, ClosetDivider[]>();
  for (const d of closet.dividers ?? []) {
    if (!finite(d.x) || !finite(d.row) || !finite(d.id)) continue;
    const row = Math.floor(d.row);
    if (row < 0 || row >= rows) continue;
    const list = dividersByRow.get(row) ?? [];
    list.push({ id: d.id, row, x: d.x });
    dividersByRow.set(row, list);
  }
  dividersByRow.forEach((list) => list.sort((a, b) => a.x - b.x || a.id - b.id));

  // Книжки по секціях; невідома секція чи ряд — у першу секцію ряду (книжка не губиться).
  const groups = new Map<string, { uuid: string; width: number; order: number }[]>();
  for (const b of books) {
    const row = finite(b.shelf_row) && b.shelf_row >= 0 ? Math.floor(b.shelf_row) : 0;
    const ids = dividersByRow.get(row)?.map((d) => d.id) ?? [];
    const col = finite(b.shelf_col) ? b.shelf_col : 0;
    const sectionId = col !== 0 && ids.includes(col) ? col : 0;
    const key = labelKey(row, sectionId);
    const list = groups.get(key) ?? [];
    list.push({
      uuid: b.uuid,
      width: spineWidth(ratios.get(b.uuid) ?? DEFAULT_SPINE_RATIO),
      order: finite(b.shelf_position) ? b.shelf_position : Number.MAX_SAFE_INTEGER,
    });
    groups.set(key, list);
  }
  groups.forEach((list) => list.sort((a, b) => a.order - b.order || a.uuid.localeCompare(b.uuid)));

  // Прохід 1: відсуваємо перегородки, за які заходять книжки, і рахуємо, де мусить стояти права стінка.
  for (let row = 0; row < rows; row++) {
    const divs = dividersByRow.get(row) ?? [];
    let start = left;
    let prevId = 0;
    for (const d of divs) {
      const list = groups.get(labelKey(row, prevId)) ?? [];
      const minX = start + usedWidth(list) + PARTITION_T / 2;
      if (d.x < minX) d.x = minX;
      start = d.x + PARTITION_T / 2;
      prevId = d.id;
    }
    const last = groups.get(labelKey(row, prevId)) ?? [];
    right = Math.max(right, start + usedWidth(last), divs.length > 0 ? start + 0.02 : -Infinity);
  }

  // Прохід 2: секції, книжки, таблички, місця для нових книжок.
  const sections: ClosetSection[] = [];
  const placements: ClosetPlacement[] = [];
  const partitions: ClosetPartition[] = [];
  const plaques: ClosetPlaque[] = [];
  const uploadTargets: ClosetUploadTarget[] = [];
  const labels: Record<string, string> = {};

  for (let row = 0; row < rows; row++) {
    const divs = dividersByRow.get(row) ?? [];
    const y = rowCenterY(row);
    const bounds: { id: number; start: number; end: number }[] = [];
    let start = left;
    let prevId = 0;
    // Перегородка стоїть на дошці й заходить у товщу дошки над нею (або в кришку): тема може зробити дошки
    // тоншими (сталь), і тоді під дошкою не лишається щілини. 5 мм недобору до верхньої грані дошки —
    // щоб торці не лежали в одній площині з поверхнею, на якій стоять книжки (мерехтіння).
    const partitionHeight = row < rows - 1 ? ROW_HEIGHT - 0.005 : rowClearHeight(row, rows) + 0.005;
    for (const d of divs) {
      bounds.push({ id: prevId, start, end: d.x - PARTITION_T / 2 });
      partitions.push({
        id: d.id,
        row,
        x: d.x,
        y: rowFloorY(row) + partitionHeight / 2,
        height: partitionHeight,
      });
      start = d.x + PARTITION_T / 2;
      prevId = d.id;
    }
    bounds.push({ id: prevId, start, end: right });

    for (const bound of bounds) {
      const list = groups.get(labelKey(row, bound.id)) ?? [];
      let cursor = bound.start + SECTION_PAD;
      const placed: ClosetPlacement[] = list.map((b) => {
        const p = { uuid: b.uuid, x: cursor + b.width / 2, y, width: b.width, row, sectionId: bound.id };
        cursor += b.width + BOOK_GAP;
        return p;
      });
      const contentEnd = placed.length > 0 ? placed[placed.length - 1].x + placed[placed.length - 1].width / 2 : bound.start;
      const key = labelKey(row, bound.id);
      const text = (closet.labels?.[key] ?? '').trim();
      if (text) labels[key] = text;
      const section: ClosetSection = { row, id: bound.id, start: bound.start, end: bound.end, books: placed, contentEnd, label: text };
      sections.push(section);
      placements.push(...placed);

      plaques.push({
        key,
        row,
        sectionId: bound.id,
        text,
        x: (bound.start + bound.end) / 2,
        y: rowFloorY(row) - BOARD_T / 2,
        maxWidth: Math.max(0.2, bound.end - bound.start - 0.12),
      });

      const emptyLeft = placed.length > 0 ? contentEnd + BOOK_GAP : bound.start + SECTION_PAD;
      const remaining = bound.end - emptyLeft;
      if (remaining >= UPLOAD_PLACEHOLDER_WIDTH - 1e-6) {
        uploadTargets.push({
          row,
          sectionId: bound.id,
          x: emptyLeft + UPLOAD_PLACEHOLDER_WIDTH / 2,
          y,
          width: UPLOAD_PLACEHOLDER_WIDTH,
          hitX: emptyLeft + remaining / 2,
          hitWidth: remaining,
        });
      }
    }
  }

  let content: ClosetLayout['content'] = null;
  if (placements.length > 0) {
    let minX = Infinity;
    let maxX = -Infinity;
    let minRow = Infinity;
    let maxRow = -Infinity;
    for (const p of placements) {
      minX = Math.min(minX, p.x - p.width / 2);
      maxX = Math.max(maxX, p.x + p.width / 2);
      minRow = Math.min(minRow, p.row);
      maxRow = Math.max(maxRow, p.row);
    }
    content = { minX, maxX, minY: rowFloorY(minRow), maxY: rowFloorY(maxRow) + BOOK_HEIGHT };
  }

  const dividers: ClosetDivider[] = [];
  dividersByRow.forEach((list) => list.forEach((d) => dividers.push({ id: d.id, row: d.row, x: round3(d.x) })));
  dividers.sort((a, b) => a.row - b.row || a.x - b.x);
  const maxId = dividers.reduce((m, d) => Math.max(m, d.id), 0);

  return {
    left,
    right,
    rows,
    sections,
    placements,
    partitions,
    plaques,
    uploadTargets,
    rowCenters: Array.from({ length: rows }, (_, r) => rowCenterY(r)),
    caseTop: caseTopY(rows),
    caseBottom: FLOOR_Y,
    outerLeft: left - SIDE_T,
    outerRight: right + SIDE_T,
    content,
    effective: {
      left: round3(left),
      right: round3(right),
      rows,
      dividers,
      labels,
      nextId: Math.max(finite(closet.nextId) ? closet.nextId : 1, maxId + 1),
    },
  };
}

export function sectionsOfRow(layout: ClosetLayout, row: number): ClosetSection[] {
  return layout.sections.filter((s) => s.row === row);
}

/** Секція ряду під точкою x (точка на перегородці дістається найближчій секції). */
export function sectionAt(layout: ClosetLayout, row: number, x: number): ClosetSection | null {
  const list = sectionsOfRow(layout, row);
  if (list.length === 0) return null;
  let best = list[0];
  let bestDist = Infinity;
  for (const s of list) {
    const d = x < s.start ? s.start - x : x > s.end ? x - s.end : 0;
    if (d < bestDist) {
      bestDist = d;
      best = s;
    }
  }
  return best;
}

export function rowAt(layout: ClosetLayout, y: number): number {
  const r = Math.round((y - rowCenterY(0)) / ROW_HEIGHT);
  return Math.min(layout.rows - 1, Math.max(0, r));
}

export interface ClosetDropTarget {
  row: number;
  sectionId: number;
  /** Позиція серед книжок секції без перетягуваної. */
  insertIndex: number;
  bookUuids: string[];
}

/**
 * Куди ляже книжка, яку тягнуть: ряд, секція, місце серед книжок. null — поза шафою або в секції
 * немає місця (перестановка в межах своєї секції дозволена завжди).
 */
export function resolveClosetDrop(
  worldX: number,
  worldY: number,
  layout: ClosetLayout,
  draggedUuid: string
): ClosetDropTarget | null {
  if (worldX < layout.left - 0.4 || worldX > layout.right + 0.4) return null;
  if (worldY < layout.caseBottom - 0.2 || worldY > layout.caseTop + 0.4) return null;
  const row = rowAt(layout, worldY);
  const section = sectionAt(layout, row, Math.min(layout.right, Math.max(layout.left, worldX)));
  if (!section) return null;
  const dragged = layout.placements.find((p) => p.uuid === draggedUuid);
  const others = section.books.filter((b) => b.uuid !== draggedUuid);
  if (!section.books.some((b) => b.uuid === draggedUuid)) {
    const width = dragged?.width ?? spineWidth(undefined);
    if (usedWidth([...others, { width }]) > section.end - section.start + 1e-6) return null;
  }
  const insertIndex = others.filter((b) => b.x < worldX).length;
  return { row, sectionId: section.id, insertIndex, bookUuids: section.books.map((b) => b.uuid) };
}

export type ClosetEditResult =
  | { ok: true; closet: ClosetState; moves: BookMove[] }
  | { ok: false; reason: 'no-room' | 'edge' | 'on-divider' | 'missing' };

/**
 * Нова перегородка там, де користувач затиснув мишу. Над книжкою — з того боку книжки, ближче до якого
 * точка (ліва половина — перед нею, права — після). У порожньому місці — саме там. Книжки праворуч
 * переходять у нову секцію й зсуваються на товщину перегородки, якщо їм вистачає місця.
 */
export function planAddDivider(layout: ClosetLayout, row: number, worldX: number): ClosetEditResult {
  const onDivider = layout.partitions.some((p) => p.row === row && Math.abs(p.x - worldX) <= PARTITION_T / 2 + 0.03);
  if (onDivider) return { ok: false, reason: 'on-divider' };
  const section = sectionAt(layout, row, worldX);
  if (!section) return { ok: false, reason: 'missing' };
  const books = section.books;
  const k = books.filter((b) => b.x < worldX).length;
  if (k === 0 && books.length > 0) return { ok: false, reason: 'edge' };
  const leftBooks = books.slice(0, k);
  const rightBooks = books.slice(k);
  const leftEnd = leftBooks.length > 0 ? section.start + usedWidth(leftBooks) : section.start;

  let x: number;
  if (rightBooks.length === 0) {
    const minX = leftEnd + PARTITION_T / 2;
    const maxX = section.end - PARTITION_T / 2 - MIN_NEW_SECTION;
    if (minX > maxX) return { ok: false, reason: 'no-room' };
    x = Math.min(maxX, Math.max(minX, worldX));
  } else {
    x = leftEnd + PARTITION_T / 2;
    const newStart = x + PARTITION_T / 2;
    if (newStart + usedWidth(rightBooks) > section.end + 1e-6) return { ok: false, reason: 'no-room' };
  }

  const eff = layout.effective;
  const id = eff.nextId;
  return {
    ok: true,
    closet: {
      ...eff,
      dividers: [...eff.dividers, { id, row, x: round3(x) }].sort((a, b) => a.row - b.row || a.x - b.x),
      nextId: id + 1,
    },
    moves: rightBooks.map((b, i) => ({ uuid: b.uuid, row, sectionId: id, position: i })),
  };
}

/** Прибрати перегородку: книжки правої секції стають у кінець лівої, підпис лишається лівій (або переходить до неї). */
export function planRemoveDivider(layout: ClosetLayout, dividerId: number): ClosetEditResult {
  const eff = layout.effective;
  const divider = eff.dividers.find((d) => d.id === dividerId);
  if (!divider) return { ok: false, reason: 'missing' };
  const list = sectionsOfRow(layout, divider.row);
  const idx = list.findIndex((s) => s.id === dividerId);
  if (idx <= 0) return { ok: false, reason: 'missing' };
  const a = list[idx - 1];
  const b = list[idx];
  const labels = { ...eff.labels };
  const ka = labelKey(divider.row, a.id);
  const kb = labelKey(divider.row, b.id);
  if (!labels[ka] && labels[kb]) labels[ka] = labels[kb];
  delete labels[kb];
  return {
    ok: true,
    closet: { ...eff, dividers: eff.dividers.filter((d) => d.id !== dividerId), labels },
    moves: b.books.map((book, i) => ({ uuid: book.uuid, row: divider.row, sectionId: a.id, position: a.books.length + i })),
  };
}

export interface StretchLimits {
  /** Ліва стінка не може піти правіше за це (книжки першої секції впираються в перегородку). */
  leftMax: number;
  leftMin: number;
  /** Права стінка не може піти лівіше за це (останні книжки чи перегородки). */
  rightMin: number;
  rightMax: number;
  rowsMin: number;
  rowsMax: number;
}

export function stretchLimits(layout: ClosetLayout): StretchLimits {
  let rightMin = layout.left + MIN_INNER_W;
  let leftMax = layout.right - MIN_INNER_W;
  for (let row = 0; row < layout.rows; row++) {
    const list = sectionsOfRow(layout, row);
    const first = list[0];
    const last = list[list.length - 1];
    if (last) rightMin = Math.max(rightMin, last.start + usedWidth(last.books), list.length > 1 ? last.start + 0.02 : -Infinity);
    if (first) leftMax = Math.min(leftMax, first.end - usedWidth(first.books) - (list.length > 1 && first.books.length === 0 ? 0.02 : 0));
  }
  const maxRow = layout.placements.reduce((m, p) => Math.max(m, p.row), -1);
  return {
    leftMax,
    leftMin: layout.right - MAX_INNER_W,
    rightMin,
    rightMax: layout.left + MAX_INNER_W,
    rowsMin: Math.max(1, maxRow + 1),
    rowsMax: MAX_ROWS,
  };
}

export type StretchEdge = 'left' | 'right' | 'top';

/** Нове положення краю шафи (значення вже у світових координатах; для 'top' — бажана кількість полиць). */
export function applyStretch(layout: ClosetLayout, edge: StretchEdge, value: number): ClosetState {
  const eff = layout.effective;
  const lim = stretchLimits(layout);
  const snap = (v: number) => Math.round(v / STRETCH_STEP) * STRETCH_STEP;
  if (edge === 'right') {
    return { ...eff, right: round3(Math.min(lim.rightMax, Math.max(lim.rightMin, snap(value)))) };
  }
  if (edge === 'left') {
    return { ...eff, left: round3(Math.min(lim.leftMax, Math.max(lim.leftMin, snap(value)))) };
  }
  const rows = Math.min(lim.rowsMax, Math.max(lim.rowsMin, Math.round(value)));
  const labels: Record<string, string> = {};
  for (const [key, text] of Object.entries(eff.labels)) {
    if (Number(key.split(':')[0]) < rows) labels[key] = text;
  }
  return { ...eff, rows, dividers: eff.dividers.filter((d) => d.row < rows), labels };
}

/** Скільки полиць дасть верхній край шафи на висоті y (для розтягування вгору). */
export function rowsForTopY(y: number): number {
  return Math.round((y - HEADROOM - BOARD_T - BOOK_HEIGHT / 2 - rowCenterY(0)) / ROW_HEIGHT) + 1;
}

/** Перше місце для нової книжки без цілі: згори донизу, зліва направо. null — шафа повна. */
export function findSpotForNewBook(layout: ClosetLayout, width: number = spineWidth(undefined)): { row: number; sectionId: number } | null {
  for (let row = layout.rows - 1; row >= 0; row--) {
    for (const s of sectionsOfRow(layout, row)) {
      if (usedWidth([...s.books, { width }]) <= s.end - s.start + 1e-6) return { row, sectionId: s.id };
    }
  }
  return null;
}

export function closetsEqual(a: ClosetState, b: ClosetState): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * Одноразове перенесення зі старої сітки відсіків (3×3 і порожнє кільце довкола) на широкі полиці.
 * Кількість рядів і ширина лишаються як були. Книжки першої групи ряду стають до лівої стінки; якщо в
 * ряду були книжки в різних відсіках, між групами ставимо перегородку на місці старої — групи не
 * зливаються, а наступні групи стоять там само, де стояли.
 */
export function migrateFromBays(
  records: (ClosetBook & { spineRatio?: number | null })[]
): { closet: ClosetState; moves: BookMove[] } {
  if (records.length === 0) return { closet: { ...DEFAULT_CLOSET, dividers: [], labels: {} }, moves: [] };

  const ratios = new Map<string, number>();
  const books = records.map((r, index) => {
    if (finite(r.spineRatio) && r.spineRatio > 0) ratios.set(r.uuid, r.spineRatio);
    return {
      uuid: r.uuid,
      user_id: 1,
      shelf_row: finite(r.shelf_row) ? r.shelf_row : 0,
      shelf_col: finite(r.shelf_col) ? r.shelf_col : 0,
      shelf_position: finite(r.shelf_position) ? r.shelf_position : index,
      shelf_slot_id: 1,
    };
  });
  // Та сама сітка 3×3, яку колишня полиця передавала в layoutBooks.
  const slots: { id: number; shelf_id: string; row: number; col: number; sort_order: number; label: null }[] = [];
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) slots.push({ id: r * 3 + c + 1, shelf_id: 'default', row: r, col: c, sort_order: r * 3 + c + 1, label: null });
  const old = layoutBooks(books, ratios, BAY_INNER, MAX_CONTENT_COLS, slots);
  if (old.bays.length === 0) return { closet: { ...DEFAULT_CLOSET, dividers: [], labels: {} }, moves: [] };

  const left = Math.min(...old.bays.map((b) => b.x)) - BAY_INNER / 2;
  const right = Math.max(...old.bays.map((b) => b.x)) + BAY_INNER / 2;
  const dividers: ClosetDivider[] = [];
  const moves: BookMove[] = [];
  let nextId = 1;

  const byRow = new Map<number, typeof old.bays>();
  for (const bay of old.bays) {
    const list = byRow.get(bay.row) ?? [];
    list.push(bay);
    byRow.set(bay.row, list);
  }
  byRow.forEach((bays, contentRow) => {
    const row = old.contentRows - contentRow;
    const occupied = bays.filter((b) => b.bookUuids.length > 0).sort((a, b) => a.x - b.x);
    occupied.forEach((bay, groupIndex) => {
      let sectionId = 0;
      if (groupIndex > 0) {
        sectionId = nextId++;
        dividers.push({ id: sectionId, row, x: round3(bay.x - BAY_INNER / 2 - DIVIDER_T / 2) });
      }
      bay.bookUuids.forEach((uuid, position) => moves.push({ uuid, row, sectionId, position }));
    });
  });

  dividers.sort((a, b) => a.row - b.row || a.x - b.x);
  return {
    closet: { left: round3(left), right: round3(right), rows: old.totalRows, dividers, labels: {}, nextId },
    moves,
  };
}
