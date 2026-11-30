/**
 * Закладки в книжці: паперові язички, що стирчать з бокового зрізу (див. ReadingDesk3D).
 *
 * Закладку ставлять на розворот (клавіша B або «⋮»), а зберігають за сторінкою й початком її тексту: після
 * перевьорстки (нова LAYOUT_VERSION, інший розмір) номери сторінок зсуваються, і закладку знаходять за текстом.
 * Без залежностей від DOM/canvas — щоб тестувати.
 */
import type { RenderBookPage } from './useBookPages';
import { buildSearchIndex, foldText, lineSearchText, searchBook } from './bookSearch';

export interface Bookmark {
  id: string;
  /** Індекс сторінки (від 0) */
  page: number;
  /** Колір паперового язичка */
  color: string;
  /** Початок тексту сторінки, зведений для пошуку: за ним закладку знаходять після перевьорстки */
  anchor: string;
  createdAt: number;
}

/** Кольори язичків — як справжні паперові закладки-стікери */
export const BOOKMARK_COLORS = ['#c8553d', '#e3b341', '#5c9b5a', '#4a7ab0', '#8b5fa8'];

const ANCHOR_LENGTH = 64;

/** Початок основного тексту сторінки (до 64 знаків), зведений для пошуку; '' — на сторінці немає тексту */
export function pageAnchor(page: RenderBookPage | undefined): string {
  let s = '';
  for (const item of page?.items ?? []) {
    if (item.type !== 'text' || !item.lines) continue;
    for (const line of item.lines) {
      const t = lineSearchText(line).text;
      if (!t) continue;
      s += (s ? ' ' : '') + t;
      if (s.length >= ANCHOR_LENGTH) return foldText(s.slice(0, ANCHOR_LENGTH));
    }
  }
  return foldText(s);
}

/** Закладка на розвороті (лівий аркуш spread): на будь-якій з двох його сторінок */
export function bookmarkOnSpread(bookmarks: Bookmark[], spread: number): Bookmark | undefined {
  return bookmarks.find((b) => b.page === spread || b.page === spread + 1);
}

/** Колір, якого найменше серед наявних язичків: сусідні закладки не зливаються */
function nextColor(bookmarks: Bookmark[]): string {
  const used = new Map(BOOKMARK_COLORS.map((c) => [c, 0]));
  for (const b of bookmarks) used.set(b.color, (used.get(b.color) ?? 0) + 1);
  let best = BOOKMARK_COLORS[0];
  for (const c of BOOKMARK_COLORS) if ((used.get(c) ?? 0) < (used.get(best) ?? 0)) best = c;
  return best;
}

/** Поставити закладку на розворот або прибрати наявну. Список завжди впорядкований за сторінками. */
export function toggleBookmark(bookmarks: Bookmark[], spread: number, pages: RenderBookPage[], now: number): Bookmark[] {
  const existing = bookmarkOnSpread(bookmarks, spread);
  if (existing) return bookmarks.filter((b) => b !== existing);
  // Прив'язуємо до сторінки з текстом: ліва буває порожньою чи ілюстрацією
  const page = !pageAnchor(pages[spread]) && pageAnchor(pages[spread + 1]) ? spread + 1 : spread;
  const added: Bookmark = { id: `${now.toString(36)}-${page}`, page, color: nextColor(bookmarks), anchor: pageAnchor(pages[page]), createdAt: now };
  return [...bookmarks, added].sort((a, b) => a.page - b.page);
}

/**
 * Після перевьорстки сторінки зсуваються: шукаємо закладку за початком тексту — спершу сторінку, що з нього
 * починається, далі сторінку, де цей текст є (розрив сторінки посунувся). Найближчу до старого місця.
 */
export function relocateBookmarks(bookmarks: Bookmark[], pages: RenderBookPage[]): { bookmarks: Bookmark[]; changed: boolean } {
  if (pages.length === 0) return { bookmarks, changed: false };
  let anchors: string[] | null = null;
  let index: ReturnType<typeof buildSearchIndex> | null = null;
  let changed = false;
  const out = bookmarks.map((b) => {
    if (!b.anchor || pageAnchor(pages[b.page]) === b.anchor) return b;
    anchors ??= pages.map(pageAnchor);
    const nearest = (candidates: number[]) =>
      candidates.reduce((best, p) => (best < 0 || Math.abs(p - b.page) < Math.abs(best - b.page) ? p : best), -1);
    let page = nearest(anchors.flatMap((a, i) => (a === b.anchor ? [i] : [])));
    if (page < 0) {
      index ??= buildSearchIndex(pages);
      page = nearest(searchBook(index, b.anchor).map((h) => h.page));
    }
    if (page < 0) page = Math.min(b.page, pages.length - 1);
    if (page === b.page) return b;
    changed = true;
    return { ...b, page };
  });
  return { bookmarks: changed ? out.sort((a, b) => a.page - b.page) : bookmarks, changed };
}

/**
 * Смуги язичків по висоті сторінки — у частках її висоти (на столі сторінка 1.75: відступ від верху 0.14, крок 0.135,
 * язичок 0.1). Кожна закладка (у порядку сторінок) має свою смугу, тож язички не налазять один на одного; на закритій
 * книжці на полиці вони стоять на тих самих висотах, що й на розкритій.
 */
export const TAB_TOP_GAP_FRACTION = 0.14 / 1.75;
export const TAB_LANE_FRACTION = 0.135 / 1.75;
export const TAB_HEIGHT_FRACTION = 0.1 / 1.75;
const TAB_LANES = Math.max(1, Math.floor((1 - 2 * TAB_TOP_GAP_FRACTION) / TAB_LANE_FRACTION));

/** Смуга i-ї закладки (у порядку сторінок): коли смуг забракне — знову згори */
export function tabLane(index: number): number {
  return index % TAB_LANES;
}

/** Центр смуги i-ї закладки: частка висоти сторінки від її середини догори */
export function tabLaneY(index: number): number {
  return 0.5 - TAB_TOP_GAP_FRACTION - (tabLane(index) + 0.5) * TAB_LANE_FRACTION;
}

/**
 * Кінчики закладок, що визирають з бокового зрізу закритої книжки на полиці: частка товщини блоку сторінок
 * (0 — перша сторінка, біля передньої палітурки; 1 — остання) і колір. Порядок — як у закладок (за сторінками),
 * від нього залежить смуга по висоті (tabLaneY).
 */
export function shelfTabTips(bookmarks: Bookmark[] | undefined, pageCount: number | undefined): { f: number; color: string }[] {
  if (!bookmarks?.length) return [];
  const last = Math.max(1, (pageCount ?? 0) - 1);
  return bookmarks.map((b) => ({ f: Math.min(1, Math.max(0, b.page / last)), color: b.color }));
}

/**
 * Де язичок на книжці: зліва (уже прочитане) чи справа, і на якій частці товщини блоку від верхньої сторінки
 * (0 — під розворотом, 1 — біля палітурки). Закладка на поточному розвороті — справа вгорі блоку.
 */
export function tabPlacement(page: number, spread: number, total: number): { side: 'left' | 'right'; depth: number } {
  if (page >= spread) {
    if (page <= spread + 1) return { side: 'right', depth: 0 };
    return { side: 'right', depth: Math.min(1, (page - spread - 2) / Math.max(1, total - spread - 3)) };
  }
  return { side: 'left', depth: Math.min(1, (spread - 1 - page) / Math.max(1, spread)) };
}
