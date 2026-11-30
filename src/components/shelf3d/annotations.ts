/**
 * Позначки читача на сторінках: маркер, підкреслення й закреслення (прив'язані до тексту) і ручка (штрихи на папері).
 *
 * Текстова позначка — діапазон у тексті книжки (BookSearchIndex.text, той самий, що й для пошуку) разом із самим
 * текстом: після перевьорстки (нова LAYOUT_VERSION) діапазон знаходимо за текстом, найближче до старого місця.
 * Штрих ручки — точки в частках сторінки і початок тексту сторінки (як у закладки): за ним знаходимо сторінку.
 * Без DOM/canvas — щоб тестувати.
 */
import type { RenderBookPage } from './useBookPages';
import { pieceIndexAt, rangeHighlights, type BookSearchIndex, type LineRef, type PageHighlight } from './bookSearch';
import { pageAnchor } from './bookmarks';

/** note — нотатка на полях: текст підкреслено пунктиром, а сама нотатка написана на полі біля рядка */
export type TextMarkKind = 'highlight' | 'underline' | 'strike' | 'note';
export type AnnotationTool = TextMarkKind | 'pen' | 'eraser';
/** Інструменти, що мають колір */
export type ColorTool = Exclude<AnnotationTool, 'eraser'>;

export interface TextAnnotation {
  id: string;
  bookUuid: string;
  kind: TextMarkKind;
  color: string;
  /** Сторінка, де позначка починається (від 0) */
  page: number;
  /** Діапазон у тексті книжки на момент верстки */
  start: number;
  end: number;
  /** Сам текст (зведений foldText): за ним позначку знаходять після перевьорстки */
  quote: string;
  /** Нотатка на полях (kind 'note'): що написав читач */
  note?: string;
  createdAt: number;
}

export interface InkAnnotation {
  id: string;
  bookUuid: string;
  kind: 'ink';
  color: string;
  /** Товщина лінії в логічних пікселях сторінки */
  width: number;
  page: number;
  /** Точки штриха в частках сторінки: x0, y0, x1, y1, … (0…1) */
  points: number[];
  /** Початок тексту сторінки — щоб знайти її після перевьорстки */
  anchor: string;
  createdAt: number;
}

export type Annotation = TextAnnotation | InkAnnotation;

/** Штрих ручки для малювання на сторінці */
export interface PageInk {
  id: string;
  color: string;
  width: number;
  points: number[];
}

/** Точка в рядку сторінки: межа між символами в пошуковому тексті рядка (lineSearchText) */
export interface TextPos extends LineRef {
  char: number;
  /** Курсор справді на рядку (а не на полях, звідки взяли найближчий рядок) — для гумки */
  onLine?: boolean;
}

/** Маркер — світлі кольори (множаться з папером), лінії й ручка — чорнила */
export const MARKER_COLORS = ['#ffd54a', '#a6e57f', '#8fd3ff', '#ffa6cb', '#ffb760'];
export const INK_COLORS = ['#c0392b', '#2a5db0', '#2e7d4f', '#2b241a', '#7b3fa0'];
export const PEN_WIDTH = 3;

export function toolPalette(tool: ColorTool): string[] {
  return tool === 'highlight' ? MARKER_COLORS : INK_COLORS;
}

export const DEFAULT_TOOL_COLORS: Record<ColorTool, string> = {
  highlight: MARKER_COLORS[0],
  underline: INK_COLORS[0],
  strike: INK_COLORS[0],
  note: INK_COLORS[2],
  pen: INK_COLORS[1],
};

/** Скільки тексту нотатки показувати на полі (решта — у картці) */
export const MARGIN_NOTE_MAX_LINES = 6;

/**
 * Нотатки на полі сторінки: кожна — біля рядка, з якого починається її текст, а якщо там уже стоїть попередня —
 * трохи нижче, впритул під нею (не налазять одна на одну). Що вже не влазить до низу поля, не показується.
 * top — верх рядка, height — висота тексту нотатки; повертає, де малювати кожну (у тому ж порядку, без невлізлих).
 */
export function layoutMarginNotes(
  notes: { id: string; top: number; height: number }[],
  gap: number,
  bottom: number
): { id: string; y: number }[] {
  const out: { id: string; y: number }[] = [];
  let free = -Infinity;
  for (const n of [...notes].sort((a, b) => a.top - b.top)) {
    const y = Math.max(n.top, free);
    if (y + n.height > bottom) continue;
    out.push({ id: n.id, y });
    free = y + n.height + gap;
  }
  return out;
}

export function newAnnotationId(now: number): string {
  const rnd =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().slice(0, 8)
      : Math.random().toString(36).slice(2, 10);
  return `${now.toString(36)}-${rnd}`;
}

/* ───────────── місце в тексті ───────────── */

const refKey = (r: LineRef) => `${r.page}:${r.area}:${r.block}:${r.line}`;
const pieceMaps = new WeakMap<BookSearchIndex, Map<string, number>>();

function pieceOfLine(index: BookSearchIndex, ref: LineRef): number | undefined {
  let map = pieceMaps.get(index);
  if (!map) {
    map = new Map();
    for (let i = 0; i < index.pieces.length; i++) map.set(refKey(index.pieces[i].ref), i);
    pieceMaps.set(index, map);
  }
  return map.get(refKey(ref));
}

/** Місце в тексті книжки для точки в рядку; null — рядка в тексті немає (порожній) */
export function offsetAt(index: BookSearchIndex, pos: TextPos): number | null {
  const i = pieceOfLine(index, pos);
  if (i == null) return null;
  const pc = index.pieces[i];
  return pc.start + Math.max(0, Math.min(pos.char, pc.length));
}

/** Сторінка, на якій стоїть місце тексту */
export function pageOfOffset(index: BookSearchIndex, offset: number): number {
  return index.pieces.length ? index.pieces[pieceIndexAt(index, offset)].ref.page : 0;
}

/**
 * Виділення побуквенно — рівно від точки натиску до точки, де відпустили (в будь-який бік), лише без пробілів і
 * переходів рядка з країв. Порожнє (start === end) — нічого не виділено (клік без руху).
 */
export function trimRange(text: string, a: number, b: number): { start: number; end: number } {
  let s = Math.max(0, Math.min(a, b));
  let e = Math.min(text.length, Math.max(a, b));
  while (s < e && /\s/.test(text[s])) s++;
  while (e > s && /\s/.test(text[e - 1])) e--;
  return { start: s, end: e };
}

/** Виділення між двома точками на сторінках, побуквенно; null — нічого не виділено або точок немає в тексті */
export function selectionBetween(index: BookSearchIndex, a: TextPos, b: TextPos): { start: number; end: number } | null {
  const oa = offsetAt(index, a);
  const ob = offsetAt(index, b);
  if (oa == null || ob == null) return null;
  const r = trimRange(index.text, oa, ob);
  return r.end > r.start ? r : null;
}

/* ───────────── створення ───────────── */

export function makeTextAnnotation(
  index: BookSearchIndex,
  bookUuid: string,
  kind: TextMarkKind,
  color: string,
  start: number,
  end: number,
  now: number
): TextAnnotation {
  return {
    id: newAnnotationId(now),
    bookUuid,
    kind,
    color,
    page: pageOfOffset(index, start),
    start,
    end,
    quote: index.folded.slice(start, end),
    createdAt: now,
  };
}

/** Точки штриха: у межах сторінки, без повторів на місці (ближче за ~1 px), 4 знаки після коми */
export function simplifyStroke(points: number[], frameW: number, frameH: number): number[] {
  const out: number[] = [];
  for (let i = 0; i + 1 < points.length; i += 2) {
    const x = Math.round(Math.min(1, Math.max(0, points[i])) * 1e4) / 1e4;
    const y = Math.round(Math.min(1, Math.max(0, points[i + 1])) * 1e4) / 1e4;
    const n = out.length;
    if (n >= 2 && Math.hypot((x - out[n - 2]) * frameW, (y - out[n - 1]) * frameH) < 1) continue;
    out.push(x, y);
  }
  // крапка (клік без руху) — короткий штрих, щоб її було видно
  if (out.length === 2) out.push(Math.min(1, out[0] + 0.5 / frameW), out[1]);
  return out;
}

export function makeInkAnnotation(
  bookUuid: string,
  pages: RenderBookPage[],
  page: number,
  color: string,
  width: number,
  points: number[],
  now: number
): InkAnnotation {
  return { id: newAnnotationId(now), bookUuid, kind: 'ink', color, width, page, points, anchor: pageAnchor(pages[page]), createdAt: now };
}

/* ───────────── малювання ───────────── */

/** Чи стоїть текстова позначка на своєму тексті (після перевьорстки й невдалого пошуку — ні: тоді не малюємо) */
export function isPlaced(index: BookSearchIndex, a: TextAnnotation): boolean {
  return a.end > a.start && index.folded.slice(a.start, a.end) === a.quote;
}

/** Текстові позначки по сторінках; додаються в map, якщо його передали */
export function annotationMarks(
  index: BookSearchIndex,
  annotations: Annotation[],
  map: Map<number, PageHighlight[]> = new Map()
): Map<number, PageHighlight[]> {
  // старіші під новішими: маркер, проведений пізніше, лягає зверху
  const text = annotations.filter((a): a is TextAnnotation => a.kind !== 'ink').sort((x, y) => x.createdAt - y.createdAt);
  for (const a of text) {
    if (!isPlaced(index, a)) continue;
    rangeHighlights(index, a.start, a.end, a.kind === 'note' ? { kind: 'note', color: a.color, id: a.id, note: a.note ?? '' } : { kind: a.kind, color: a.color }, map);
  }
  return map;
}

/** Штрихи ручки по сторінках */
export function inkByPage(annotations: Annotation[]): Map<number, PageInk[]> {
  const map = new Map<number, PageInk[]>();
  for (const a of annotations) {
    if (a.kind !== 'ink') continue;
    let list = map.get(a.page);
    if (!list) map.set(a.page, (list = []));
    list.push({ id: a.id, color: a.color, width: a.width, points: a.points });
  }
  return map;
}

/** Кілька карт позначок в одну (порядок — порядок малювання) */
export function mergeMarks(...maps: (Map<number, PageHighlight[]> | null | undefined)[]): Map<number, PageHighlight[]> | null {
  const present = maps.filter((m): m is Map<number, PageHighlight[]> => !!m && m.size > 0);
  if (present.length === 0) return null;
  if (present.length === 1) return present[0];
  const out = new Map<number, PageHighlight[]>();
  for (const m of present) m.forEach((list, page) => out.set(page, [...(out.get(page) ?? []), ...list]));
  return out;
}

/* ───────────── гумка ───────────── */

/** Текстові позначки, що накривають місце offset у тексті */
export function textAnnotationsAt(annotations: Annotation[], offset: number): TextAnnotation[] {
  return annotations.filter((a): a is TextAnnotation => a.kind !== 'ink' && a.start <= offset && offset < a.end);
}

function distToSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  const t = len2 > 0 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2)) : 0;
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

/** Штрихи на сторінці, ближчі до точки (частки сторінки) за tolerancePx логічних пікселів */
export function inkNear(
  annotations: Annotation[],
  page: number,
  x: number,
  y: number,
  tolerancePx: number,
  frameW: number,
  frameH: number
): InkAnnotation[] {
  const px = x * frameW;
  const py = y * frameH;
  return annotations.filter((a): a is InkAnnotation => {
    if (a.kind !== 'ink' || a.page !== page) return false;
    const p = a.points;
    const reach = tolerancePx + a.width / 2;
    for (let i = 0; i + 3 < p.length; i += 2) {
      if (distToSegment(px, py, p[i] * frameW, p[i + 1] * frameH, p[i + 2] * frameW, p[i + 3] * frameH) <= reach) return true;
    }
    return p.length === 2 && Math.hypot(px - p[0] * frameW, py - p[1] * frameH) <= reach;
  });
}

/* ───────────── після перевьорстки ───────────── */

/**
 * Позначки на новій верстці: текстові — за своїм текстом (найближче до старого місця), штрихи — за початком тексту
 * сторінки. Що не знайшлося, лишається як є (текстова тоді не малюється, див. isPlaced). changed — що треба зберегти.
 */
export function relocateAnnotations(
  index: BookSearchIndex,
  pages: RenderBookPage[],
  annotations: Annotation[]
): { annotations: Annotation[]; changed: Annotation[] } {
  let anchors: string[] | null = null;
  const changed: Annotation[] = [];
  const out = annotations.map((a): Annotation => {
    if (a.kind === 'ink') {
      if (!a.anchor || pageAnchor(pages[a.page]) === a.anchor) return a;
      anchors ??= pages.map(pageAnchor);
      let best = -1;
      anchors.forEach((anchor, i) => {
        if (anchor === a.anchor && (best < 0 || Math.abs(i - a.page) < Math.abs(best - a.page))) best = i;
      });
      if (best < 0 || best === a.page) return a;
      const moved: InkAnnotation = { ...a, page: best };
      changed.push(moved);
      return moved;
    }
    if (isPlaced(index, a) || !a.quote) return a;
    let best = -1;
    for (let i = index.folded.indexOf(a.quote); i >= 0; i = index.folded.indexOf(a.quote, i + 1)) {
      if (best < 0 || Math.abs(i - a.start) < Math.abs(best - a.start)) best = i;
    }
    if (best < 0) return a;
    const moved: TextAnnotation = { ...a, start: best, end: best + a.quote.length, page: pageOfOffset(index, best) };
    changed.push(moved);
    return moved;
  });
  return { annotations: out, changed };
}
