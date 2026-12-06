import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import ePub from 'epubjs';
import { hyphenateSync as hyphenateUk } from 'hyphen/uk';
import { hyphenateSync as hyphenateEn } from 'hyphen/en-us';
import { db, BookRecord } from '../../db';
import { imageSize } from '../../utils/convert/util';
import {
  DocStats,
  TextBlockInfo,
  TocLabelInfo,
  buildTocNavIndex,
  bytesFingerprint,
  endsFrontMatter,
  findNavigationBlocks,
  findTocHeadings,
  findTocLikeBlocks,
  headingKey,
  inkBounds,
  isContentsDocument,
  isCoverDocument,
  isInternalHref,
  isOrnamentBounds,
  isStandaloneFrontPage,
  localizeStandardHeading,
  mergeSamePageToc,
  planEpubImage,
  planTrimmedImage,
  contentBounds,
  ImagePlanInput,
  InkBounds,
  PixelRect,
} from './epubContents';
import { NoteEntry, NoteSource, detectNotes, fileKeyOf, labelPrefixLength } from './epubNotes';
import { isContentsHeading } from './pdfContents';
import { StyleSheetIndex, emptyStyleSheet, parseStyleSheet, resolveStyle } from './epubStyles';
import { lineSearchText, type PageHighlight } from './bookSearch';
import { MARGIN_NOTE_MAX_LINES, layoutMarginNotes, type PageInk, type TextPos } from './annotations';
import { lruGet, lruSet } from './lru';
import {
  STYLE_BOLD,
  STYLE_ITALIC,
  STYLE_NOTE,
  StyleFonts,
  StyledChunk,
  chunksToRichText,
  countNotes,
  fontForStyle,
  hasNoteMarker,
  hasStyles,
  measureRich,
  mergeStyleRuns,
  normalizeToken,
  segmentsOf,
  splitAtBreaks,
  stripStyles,
  unwrapStyled,
  wrapStyled,
} from './richText';

/**
 * Версія розмітки сторінок. Збережені в IndexedDB `parsedPages` зі старішою версією
 * мають інші розміри/шрифт, тому такі книги треба додати наново (див. `needsReparse`).
 */
export const LAYOUT_VERSION = 28;

export interface RenderPageItem {
  type: 'text' | 'image';
  lines?: string[];
  isHeading?: boolean;
  /** Рядок по центру (орнамент «* * *» тощо) */
  centered?: boolean;
  /** Вирівнювання з таблиці стилів книги (епіграфи, присвяти, вихідні дані по центру; підписи праворуч).
   *  left — рядки без вирівнювання по ширині (вірші й інші тексти, де рядки розділені <br>). */
  align?: 'left' | 'center' | 'right';
  /** Перший рядок елемента починає абзац → червоний рядок (відступ) */
  indentFirst?: boolean;
  /** Останній рядок елемента закінчує абзац → не розтягується по ширині.
   *  false = абзац продовжується на наступній сторінці. undefined (старі дані) = true. */
  endsParagraph?: boolean;
  spaceBefore?: number;
  spaceAfter?: number;
  dataUrl?: string;
  w?: number;
  h?: number;
  isFullPage?: boolean;
  /** Зображення на весь аркуш, ігноруючи поля текстового блоку (сторінки PDF) */
  fullBleed?: boolean;
  /**
   * Картинка на розворот (дві сторінки): `w`/`h` — розмір усієї картинки на розвороті (2 аркуші завширшки);
   * ця сторінка малює свою половину — ліву або праву.
   */
  spread?: 'left' | 'right';
  /**
   * Показати лише цю частину картинки (у її пікселях): порожні поля полотна обрізано, щоб вміст — титул, ілюстрація —
   * зайняв сторінку. `w`/`h` — розмір обрізаного на сторінці. Без поля — вся картинка.
   */
  crop?: { x: number; y: number; w: number; h: number };
}

/** Примітка внизу сторінки: готові рядки (перший токен — підпис), набрані дрібним шрифтом */
export interface PageNote {
  lines: string[];
}

/** Примітка, що її передають у верстальник: підпис і текст (з маркерами курсиву) */
export interface NoteInput {
  label: string;
  text: string;
}

export interface RenderBookPage {
  items: RenderPageItem[];
  /** Назва розділу для колонтитула на правій сторінці */
  head?: string;
  /** Примітки до рядків цієї сторінки: малюються внизу текстового блоку (місце під них уже враховано у верстці) */
  notes?: PageNote[];
  /** LAYOUT_VERSION, з якою розібрано сторінку */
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

/**
 * Усі розміри — в «логічних» пікселях полотна canvasWidth × canvasHeight.
 * Співвідношення canvasWidth / canvasHeight МАЄ збігатися з pageWidth / pageHeight
 * у ReadingDesk3D (там ширина виводиться з нього автоматично).
 * Реальний розмір canvas підбирається під розмір вікна (getRenderScale), щоб текст був 1:1 до пікселів екрана.
 */
export const PAGE_FRAME = {
  canvasWidth: 960,
  canvasHeight: 1400,

  /** верх текстового блоку (верх рядкової коробки, не базова лінія) */
  top: 98,
  width: 760,
  height: 1188,
  leftMarginOuter: 85,
  leftMarginInner: 115,

  fontNormal: '400 24px "Literata", Georgia, serif',
  fontHeading: '600 31px "Literata", Georgia, serif',
  fontMeasureNormal: '400 24px "Literata", Georgia, serif',
  fontMeasureHeading: '600 31px "Literata", Georgia, serif',
  /** Курсив і жирний усередині абзаців */
  fontItalic: 'italic 400 24px "Literata", Georgia, serif',
  fontBold: '700 24px "Literata", Georgia, serif',
  fontBoldItalic: 'italic 700 24px "Literata", Georgia, serif',
  lineHeightNormal: 36,
  lineHeightHeading: 44,
  /** де в рядковій коробці стоїть базова лінія */
  baselineRatio: 0.74,
  /** у книжці абзаци не розділяють проміжком, лише відступом */
  paragraphGap: 0,
  indent: 34,
  headingSpaceTop: 88,
  headingSpaceBefore: 40,
  headingSpaceAfter: 36,

  /** Маркер примітки в тексті — малий піднесений підпис — і дрібний шрифт приміток внизу сторінки */
  fontMarker: '400 15px "Literata", Georgia, serif',
  markerRaise: 9,
  fontNote: '400 19px "Literata", Georgia, serif',
  fontNoteItalic: 'italic 400 19px "Literata", Georgia, serif',
  fontNoteBold: '700 19px "Literata", Georgia, serif',
  fontNoteBoldItalic: 'italic 700 19px "Literata", Georgia, serif',
  fontNoteMarker: '400 13px "Literata", Georgia, serif',
  noteMarkerRaise: 7,
  noteLineHeight: 26,
  /** над приміткою: простір для розділової лінії й відступ від тексту */
  noteRuleGap: 24,
  /** між примітками однієї сторінки */
  noteParaGap: 4,
  noteRuleWidth: 150,
  /** примітка довша за стільки рядків скорочується («…»): далі це вже не примітка */
  noteMaxLines: 9,
};

/** Шрифти основного тексту за стилем слова */
export const BODY_FONTS: StyleFonts = {
  normal: PAGE_FRAME.fontNormal,
  italic: PAGE_FRAME.fontItalic,
  bold: PAGE_FRAME.fontBold,
  boldItalic: PAGE_FRAME.fontBoldItalic,
  note: PAGE_FRAME.fontMarker,
  noteRaise: PAGE_FRAME.markerRaise,
};

/** Шрифти приміток внизу сторінки */
export const NOTE_FONTS: StyleFonts = {
  normal: PAGE_FRAME.fontNote,
  italic: PAGE_FRAME.fontNoteItalic,
  bold: PAGE_FRAME.fontNoteBold,
  boldItalic: PAGE_FRAME.fontNoteBoldItalic,
  note: PAGE_FRAME.fontNoteMarker,
  noteRaise: PAGE_FRAME.noteMarkerRaise,
};

/** Висота, яку займає блок приміток внизу сторінки (розділова лінія, рядки й проміжки); 0, якщо приміток немає */
export function notesBlockHeight(notes: PageNote[] | undefined): number {
  if (!notes || notes.length === 0) return 0;
  let h = PAGE_FRAME.noteRuleGap;
  notes.forEach((n, i) => {
    h += n.lines.length * PAGE_FRAME.noteLineHeight + (i > 0 ? PAGE_FRAME.noteParaGap : 0);
  });
  return h;
}

export const TOC_LAYOUT = {
  leftTopOffset: 185,
  rightTopOffset: 110,
  rowHeight: 48,
  leftItemsMax: 20,
  rightItemsMax: 25,
};

export function isTocDivider(label: string, hasChildren = false): boolean {
  if (hasChildren) return true;
  const s = label.trim();
  if (!s) return false;

  const seasonPattern =
    /^(весна|літо|осінь|зима|лето|spring|summer|autumn|fall|winter|вершина\s+літа|початок\s+[а-яіїєґa-z]+|кінець\s+[а-яіїєґa-z]+|середина\s+[а-яіїєґa-z]+|рання\s+[а-яіїєґa-z]+|пізня\s+[а-яіїєґa-z]+|midsummer|midwinter)/i;
  const partPattern = /^(частина|книга|том|part|book|volume|act|акт)\s+([ivxlcdm\d]+|[а-яіїєґa-z]+)?$/i;

  if (seasonPattern.test(s)) {
    if (!/^(глава|розділ|chapter)\b/i.test(s)) {
      return true;
    }
  }
  if (partPattern.test(s)) {
    return true;
  }
  return false;
}

export function getTocPageInfo(pageNum: number): { startIndex: number; maxItems: number; topOffset: number } {
  if (pageNum <= 1) {
    return {
      startIndex: 0,
      maxItems: TOC_LAYOUT.leftItemsMax,
      topOffset: TOC_LAYOUT.leftTopOffset,
    };
  }
  const startIndex = TOC_LAYOUT.leftItemsMax + (pageNum - 2) * TOC_LAYOUT.rightItemsMax;
  return {
    startIndex,
    maxItems: TOC_LAYOUT.rightItemsMax,
    topOffset: TOC_LAYOUT.rightTopOffset,
  };
}

export function getTotalTocPages(totalItems: number): number {
  if (totalItems <= TOC_LAYOUT.leftItemsMax) {
    return 2;
  }
  const raw = 1 + Math.ceil((totalItems - TOC_LAYOUT.leftItemsMax) / TOC_LAYOUT.rightItemsMax);
  return raw % 2 === 0 ? raw : raw + 1;
}

/* ───────────────────────── кеші ───────────────────────── */

// Картинки (data URL) відкритих книжок: без межі кілька коміксів поспіль з'їдали сотні мегабайтів. Витіснена картинка
// просто завантажиться знову, коли її сторінку малюватимуть (полотен тримаємо 16, тож 24 картинок вистачає з запасом).
const MAX_CACHED_IMAGES = 24;
const globalImageCache = new Map<string, HTMLImageElement>();

/** LRU-кеш готових сторінок. Раніше кеш ріс без обмежень (по ~5 МБ на сторінку). */
// Полотна великі (до ~17 МБ кожне), тому тримаємо менше
const MAX_CACHED_CANVASES = 16;
const persistentCanvasCache = new Map<string, HTMLCanvasElement>();

function cacheGet(key: string): HTMLCanvasElement | undefined {
  return lruGet(persistentCanvasCache, key);
}

function cacheSet(key: string, canvas: HTMLCanvasElement) {
  lruSet(persistentCanvasCache, key, canvas, MAX_CACHED_CANVASES);
}

const wordWidthCache = new Map<string, number>();

function cachedWidth(ctx: CanvasRenderingContext2D, text: string): number {
  const key = `${ctx.font}|${text}`;
  let w = wordWidthCache.get(key);
  if (w === undefined) {
    w = ctx.measureText(text).width;
    if (wordWidthCache.size > 40000) wordWidthCache.clear();
    wordWidthCache.set(key, w);
  }
  return w;
}

/* ───────────────────────── шрифти ───────────────────────── */

/** Дочекатись Literata/Cinzel, щоб парсер і canvas не мірили запасним Georgia. */
export async function loadBookFonts(): Promise<void> {
  const fonts = typeof document !== 'undefined' ? (document as any).fonts : null;
  if (!fonts || typeof fonts.load !== 'function') return;
  const sample = 'Привіт, світе! Hello 123';
  try {
    await Promise.all([
      fonts.load(PAGE_FRAME.fontNormal, sample),
      fonts.load(PAGE_FRAME.fontHeading, sample),
      fonts.load(PAGE_FRAME.fontItalic, sample),
      fonts.load(PAGE_FRAME.fontBold, sample),
      fonts.load(PAGE_FRAME.fontBoldItalic, sample),
      fonts.load('500 17px "Literata"', sample),
      fonts.load('italic 500 20px "Literata"', sample),
      fonts.load('700 28px "Cinzel"', 'Зміст ABC'),
    ]);
  } catch {
    /* не критично */
  }
}

function fontsAlreadyLoaded(): boolean {
  const fonts = typeof document !== 'undefined' ? (document as any).fonts : null;
  if (!fonts || typeof fonts.check !== 'function') return true;
  try {
    return fonts.check(PAGE_FRAME.fontNormal, 'Привіт') && fonts.check(PAGE_FRAME.fontHeading, 'Привіт');
  } catch {
    return true;
  }
}

/* ───────────────────────── папір ───────────────────────── */

let cachedPaperLeft: HTMLCanvasElement | null = null;
let cachedPaperRight: HTMLCanvasElement | null = null;

/** pxW / pxH — реальні розміри canvas у пікселях (з урахуванням renderScale). */
function getCachedPaperBackground(isLeft: boolean, pxW: number, pxH: number): HTMLCanvasElement {
  if (isLeft && cachedPaperLeft && cachedPaperLeft.width === pxW) return cachedPaperLeft;
  if (!isLeft && cachedPaperRight && cachedPaperRight.width === pxW) return cachedPaperRight;

  const canvas = document.createElement('canvas');
  canvas.width = pxW;
  canvas.height = pxH;
  const ctx = canvas.getContext('2d')!;

  // Світліший папір, вузька й м'яка тінь біля жолоба (раніше була широка коричнева смуга).
  const grad = ctx.createLinearGradient(0, 0, pxW, 0);
  if (isLeft) {
    grad.addColorStop(0, '#d9ceb6');
    grad.addColorStop(0.04, '#e3d8c2');
    grad.addColorStop(0.8, '#e6dcc7');
    grad.addColorStop(0.93, '#d9ccb2');
    grad.addColorStop(1, '#b9a685');
  } else {
    grad.addColorStop(0, '#b9a685');
    grad.addColorStop(0.07, '#d9ccb2');
    grad.addColorStop(0.2, '#e6dcc7');
    grad.addColorStop(0.96, '#e3d8c2');
    grad.addColorStop(1, '#d9ceb6');
  }
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, pxW, pxH);

  // Дрібне «зерно» паперу
  ctx.fillStyle = 'rgba(40, 24, 10, 0.035)';
  const specks = Math.round((pxW * pxH) / 280);
  for (let i = 0; i < specks; i++) {
    ctx.fillRect(Math.random() * pxW, Math.random() * pxH, 1.5, 1.5);
  }

  if (isLeft) cachedPaperLeft = canvas;
  else cachedPaperRight = canvas;
  return canvas;
}

/**
 * Сторінка на екрані займає ≈72% висоти вікна, але книжка стоїть під кутом (перспектива), тож полотно
 * 1:1 до екрана дає м'який текст і «драбинки». Малюємо з запасом ×1.6 і даємо відеокарті мипмапи
 * та анізотропну фільтрацію (див. ReadingDesk3D) — так текст лишається чітким на нахиленій сторінці.
 * Стеля обмежує пам'ять: полотно 1.8× = ~17 МБ.
 */
export function getRenderScale(): number {
  if (typeof window === 'undefined') return 1;
  const dpr = window.devicePixelRatio || 1;
  const target = (window.innerHeight * dpr * 0.74) / PAGE_FRAME.canvasHeight;
  return Math.min(1.8, Math.max(1, Math.round(target * 1.6 * 10) / 10));
}

function createPageCanvas(isLeft: boolean) {
  const s = getRenderScale();
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(PAGE_FRAME.canvasWidth * s);
  canvas.height = Math.round(PAGE_FRAME.canvasHeight * s);
  const ctx = canvas.getContext('2d')!;
  ctx.drawImage(getCachedPaperBackground(isLeft, canvas.width, canvas.height), 0, 0);
  ctx.scale(s, s); // далі малюємо в логічних координатах
  return { canvas, ctx };
}

/* ───────────────────────── малювання сторінки ───────────────────────── */

function pageSignature(page: RenderBookPage | undefined, title: string): string {
  if (!page || !page.items || page.items.length === 0) return '0';
  let h = 5381;
  const feed = (s: string) => {
    for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  };
  for (const it of page.items) {
    feed(it.type);
    feed(`${it.indentFirst ? 1 : 0}${it.endsParagraph === false ? 0 : 1}${it.isHeading ? 1 : 0}${it.centered ? 1 : 0}${it.align || ''}${it.spaceBefore ?? ''}`);
    if (it.lines) {
      for (const l of it.lines) feed(l);
    } else {
      feed(`${it.w}x${it.h}:${it.dataUrl ? it.dataUrl.length : 0}:${it.spread || ''}`);
      if (it.crop) feed(`crop${it.crop.x},${it.crop.y},${it.crop.w},${it.crop.h}`);
    }
  }
  if (page.notes) for (const n of page.notes) for (const l of n.lines) feed(l);
  feed(page.head || '');
  feed(title);
  return (h >>> 0).toString(36);
}

/** Ширина рядка чи слова з урахуванням курсиву, жирного й маркерів приміток (поточний ctx.font — звичайний шрифт) */
function richWidth(ctx: CanvasRenderingContext2D, s: string, fonts: StyleFonts = BODY_FONTS): number {
  if (!hasStyles(s)) return cachedWidth(ctx, s);
  const saved = ctx.font;
  let w = 0;
  for (const seg of segmentsOf(s)) {
    ctx.font = fontForStyle(fonts, seg.style);
    w += cachedWidth(ctx, seg.text);
  }
  ctx.font = saved;
  return w;
}

/**
 * Малює рядок зі стилізованими словами. align: left — x це лівий край, center — центр, right — правий край.
 * Маркер примітки малюється малим шрифтом і піднятий над базовою лінією.
 */
function fillRich(
  ctx: CanvasRenderingContext2D,
  s: string,
  x: number,
  y: number,
  align: 'left' | 'center' | 'right' = 'left',
  fonts: StyleFonts = BODY_FONTS
) {
  if (!hasStyles(s)) {
    ctx.textAlign = align;
    ctx.fillText(s, x, y);
    ctx.textAlign = 'left';
    return;
  }
  const saved = ctx.font;
  const segs = segmentsOf(s);
  const widths = segs.map((seg) => {
    ctx.font = fontForStyle(fonts, seg.style);
    return cachedWidth(ctx, seg.text);
  });
  const total = widths.reduce((a, b) => a + b, 0);
  let cx = align === 'center' ? x - total / 2 : align === 'right' ? x - total : x;
  ctx.textAlign = 'left';
  segs.forEach((seg, i) => {
    ctx.font = fontForStyle(fonts, seg.style);
    ctx.fillText(seg.text, cx, seg.style & STYLE_NOTE ? y - (fonts.noteRaise ?? 0) : y);
    cx += widths[i];
  });
  ctx.font = saved;
}

/**
 * Початки й ширини слів рядка, розтягнутого на всю ширину. null — рядок малюють як є: одне слово, або він вийшов би
 * надто розрідженим чи стиснутим.
 */
function justifiedWordXs(
  ctx: CanvasRenderingContext2D,
  words: string[],
  x: number,
  width: number,
  fonts: StyleFonts
): { xs: number[]; ws: number[] } | null {
  if (words.length < 2) return null;
  let wordsW = 0;
  const ws = words.map((w) => {
    const v = richWidth(ctx, w, fonts);
    wordsW += v;
    return v;
  });
  const natural = cachedWidth(ctx, ' ');
  const gap = (width - wordsW) / (words.length - 1);
  if (gap < natural * 0.7 || gap > natural * 3.5) return null;
  const xs: number[] = [];
  let cx = x;
  for (let i = 0; i < words.length; i++) {
    xs.push(cx);
    cx += ws[i] + gap;
  }
  return { xs, ws };
}

function drawJustifiedLine(
  ctx: CanvasRenderingContext2D,
  line: string,
  x: number,
  y: number,
  width: number,
  fonts: StyleFonts = BODY_FONTS
) {
  const words = line.split(' ');
  const j = justifiedWordXs(ctx, words, x, width, fonts);
  if (!j) {
    fillRich(ctx, line, x, y, 'left', fonts);
    return;
  }
  for (let i = 0; i < words.length; i++) fillRich(ctx, words[i], j.xs[i], y, 'left', fonts);
}

/* ───────────────────────── підсвітка знайденого ───────────────────────── */

/** Як рядок стоїть на сторінці: з якого краю (чи від центру) він іде, або розтягнутий на ширину */
interface LinePlace {
  x: number;
  align?: 'left' | 'center' | 'right';
  justifyWidth?: number;
}

/** x сирого зміщення в рядку — так само, як його малюють fillRich і drawJustifiedLine */
function lineXAt(ctx: CanvasRenderingContext2D, line: string, rawPos: number, place: LinePlace, fonts: StyleFonts): number {
  if (place.justifyWidth != null) {
    const words = line.split(' ');
    const j = justifiedWordXs(ctx, words, place.x, place.justifyWidth, fonts);
    if (j) {
      let start = 0;
      for (let i = 0; i < words.length; i++) {
        const end = start + words[i].length;
        if (rawPos <= end) return j.xs[i] + richWidth(ctx, words[i].slice(0, Math.max(0, rawPos - start)), fonts);
        start = end + 1;
      }
      return j.xs[words.length - 1] + j.ws[words.length - 1];
    }
  }
  const align = place.align ?? 'left';
  const total = align === 'left' ? 0 : richWidth(ctx, line, fonts);
  const x0 = align === 'left' ? place.x : align === 'center' ? place.x - total / 2 : place.x - total;
  return x0 + richWidth(ctx, line.slice(0, rawPos), fonts);
}

const MARK_SOFT = 'rgba(255, 214, 72, 0.5)';
const MARK_STRONG = 'rgba(255, 168, 24, 0.8)';
/** Виділення, поки його тягнуть мишею (інструмент маркер / підкреслення / закреслення) */
const MARK_SELECT = 'rgba(74, 132, 255, 0.3)';

const pxOf = (font: string): number => Number(/(\d+(?:\.\d+)?)px/.exec(font)?.[1] ?? 24);

/** Маркер читача: його колір, напівпрозорий (множиться з папером, як справжній текстовий маркер) */
function markerFill(color: string | undefined): string {
  if (!color || !/^#[0-9a-f]{6}$/i.test(color)) return MARK_SOFT;
  const n = parseInt(color.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, 0.62)`;
}

const isLineMark = (m: PageHighlight) => m.kind === 'underline' || m.kind === 'strike' || m.kind === 'note';

/** Маркер під знайденим словом: малюється ДО тексту рядка й множиться з папером, як справжній текстовий маркер */
function drawMarks(
  ctx: CanvasRenderingContext2D,
  line: string,
  marks: PageHighlight[] | undefined,
  place: LinePlace,
  baselineY: number,
  fontPx: number,
  fonts: StyleFonts
) {
  if (!marks || marks.length === 0) return;
  const fills = marks.filter((m) => !isLineMark(m));
  if (fills.length === 0) return;
  const { raw } = lineSearchText(line);
  if (raw.length === 0) return;
  ctx.save();
  ctx.globalCompositeOperation = 'multiply';
  for (const m of fills) {
    const from = Math.min(m.from, raw.length - 1);
    const to = Math.min(Math.max(m.to, from + 1), raw.length);
    const x0 = lineXAt(ctx, line, raw[from], place, fonts);
    const x1 = lineXAt(ctx, line, raw[to - 1] + 1, place, fonts);
    const top = baselineY - fontPx * 0.84;
    const h = fontPx * 1.12;
    const left = x0 - 3;
    const w = x1 - x0 + 6;
    const r = Math.min(fontPx * 0.2, w / 2);
    ctx.fillStyle =
      m.kind === 'select' ? MARK_SELECT : m.kind === 'highlight' ? markerFill(m.color) : m.strong ? MARK_STRONG : MARK_SOFT;
    ctx.beginPath();
    ctx.moveTo(left + r, top);
    ctx.arcTo(left + w, top, left + w, top + h, r);
    ctx.arcTo(left + w, top + h, left, top + h, r);
    ctx.arcTo(left, top + h, left, top, r);
    ctx.arcTo(left, top, left + w, top, r);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
}

/** Підкреслення й закреслення читача: лінії чорнилом ПІСЛЯ тексту рядка (закреслення має лягти поверх літер) */
function drawLineMarks(
  ctx: CanvasRenderingContext2D,
  line: string,
  marks: PageHighlight[] | undefined,
  place: LinePlace,
  baselineY: number,
  fontPx: number,
  fonts: StyleFonts
) {
  if (!marks || marks.length === 0) return;
  const lines = marks.filter(isLineMark);
  if (lines.length === 0) return;
  const { raw } = lineSearchText(line);
  if (raw.length === 0) return;
  ctx.save();
  ctx.globalCompositeOperation = 'multiply';
  ctx.lineCap = 'round';
  ctx.lineWidth = Math.max(1.6, fontPx * 0.075);
  for (const m of lines) {
    const from = Math.min(m.from, raw.length - 1);
    const to = Math.min(Math.max(m.to, from + 1), raw.length);
    const x0 = lineXAt(ctx, line, raw[from], place, fonts);
    const x1 = lineXAt(ctx, line, raw[to - 1] + 1, place, fonts);
    const y = m.kind === 'strike' ? baselineY - fontPx * 0.29 : baselineY + fontPx * 0.17;
    ctx.strokeStyle = m.color ?? '#c0392b';
    // текст із нотаткою на полях — пунктиром, щоб не сплутати з підкресленням
    ctx.setLineDash(m.kind === 'note' ? [4, 3] : []);
    ctx.beginPath();
    ctx.moveTo(x0, y);
    ctx.lineTo(x1, y);
    ctx.stroke();
  }
  ctx.restore();
}

/** Нотатки на полях: дрібний курсив на зовнішньому полі сторінки */
const MARGIN_NOTE_FONT = 'italic 400 14px "Literata", Georgia, serif';
const MARGIN_NOTE_LINE = 17;

/** Де на сторінці стоїть нотатка на полях — щоб клік по ній її відкривав (pageNoteAt) */
interface NoteBox {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * Текст у рядки заданої ширини. Слово, що не влазить, переноситься за складами, як у книжці (той самий
 * переносник); якщо й склад не влазить навіть у порожній рядок — по буквах. Більше maxLines — останній рядок з «…».
 */
function wrapNoteText(ctx: CanvasRenderingContext2D, text: string, width: number, maxLines: number): string[] {
  const lines: string[] = [];
  const fits = (s: string) => ctx.measureText(s).width <= width;
  for (const para of text.trim().split(/\r?\n/)) {
    let line = '';
    for (const word of para.split(/\s+/).filter(Boolean)) {
      const tryLine = line ? `${line} ${word}` : word;
      if (fits(tryLine)) {
        line = tryLine;
        continue;
      }
      const cuts = (/[Ѐ-ӿ]/.test(word) ? hyphenatorUk : hyphenatorEn)(word);
      let rest = word;
      let given = 0; // скільки букв слова вже стоїть у попередніх рядках
      while (rest) {
        const prefix = line ? `${line} ` : '';
        if (fits(prefix + rest)) {
          line = prefix + rest;
          rest = '';
          break;
        }
        // найдовший шматок до складу, що влазить разом із дефісом
        let best = 0;
        for (const cut of cuts) {
          const k = cut - given;
          if (k > 0 && k < rest.length && fits(`${prefix}${rest.slice(0, k)}-`)) best = k;
        }
        if (best > 0) {
          lines.push(`${prefix}${rest.slice(0, best)}-`);
          rest = rest.slice(best);
          given += best;
          line = '';
          continue;
        }
        if (line) {
          // на цьому рядку слову місця немає — з нового
          lines.push(line);
          line = '';
          continue;
        }
        // навіть склад не влазить у порожній рядок — ріжемо по буквах
        let n = rest.length - 1;
        while (n > 1 && !fits(`${rest.slice(0, n)}-`)) n--;
        lines.push(`${rest.slice(0, n)}-`);
        rest = rest.slice(n);
        given += n;
      }
    }
    if (line) lines.push(line);
  }
  if (lines.length <= maxLines) return lines;
  const kept = lines.slice(0, maxLines);
  let last = kept[maxLines - 1];
  while (last.length > 1 && !fits(`${last}…`)) last = last.slice(0, -1);
  kept[maxLines - 1] = `${last.trimEnd()}…`;
  return kept;
}

/**
 * Нотатки на зовнішньому полі: біля рядка, з якого починається позначка; на лівій сторінці вирівняні до тексту
 * (праворуч), на правій — ліворуч. Повертає, де стоїть кожна (для кліку).
 */
function drawMarginNotes(ctx: CanvasRenderingContext2D, marks: PageHighlight[] | null, boxes: PageLineBox[], isLeft: boolean): NoteBox[] {
  if (!marks) return [];
  const firsts = new Map<string, { mark: PageHighlight; top: number }>();
  for (const m of marks) {
    if (m.kind !== 'note' || !m.id || firsts.has(m.id)) continue;
    const box = boxes.find((b) => b.area === m.area && b.block === m.block && b.line === m.line);
    if (box) firsts.set(m.id, { mark: m, top: box.top });
  }
  if (firsts.size === 0) return [];
  const marginW = isLeft ? PAGE_FRAME.leftMarginOuter : PAGE_FRAME.canvasWidth - PAGE_FRAME.leftMarginInner - PAGE_FRAME.width;
  const x0 = isLeft ? 6 : PAGE_FRAME.leftMarginInner + PAGE_FRAME.width + 7;
  const width = marginW - 13;
  ctx.save();
  ctx.font = MARGIN_NOTE_FONT;
  const blocks = Array.from(firsts.entries()).map(([id, f]) => {
    const lines = wrapNoteText(ctx, f.mark.note ?? '', width, MARGIN_NOTE_MAX_LINES);
    return { id, top: f.top + 4, height: lines.length * MARGIN_NOTE_LINE, lines, color: f.mark.color };
  });
  const placed = layoutMarginNotes(
    blocks.filter((b) => b.lines.length > 0),
    8,
    PAGE_FRAME.canvasHeight - 70
  );
  const out: NoteBox[] = [];
  ctx.globalCompositeOperation = 'multiply';
  ctx.textAlign = isLeft ? 'right' : 'left';
  ctx.textBaseline = 'alphabetic';
  for (const p of placed) {
    const b = blocks.find((x) => x.id === p.id)!;
    ctx.fillStyle = b.color ?? '#2e7d4f';
    b.lines.forEach((line, i) => ctx.fillText(line, isLeft ? x0 + width : x0, p.y + (i + 1) * MARGIN_NOTE_LINE - 4));
    out.push({ id: p.id, x: x0 - 6, y: p.y - 4, w: width + 12, h: b.height + 8 });
  }
  ctx.restore();
  return out;
}

/** Нотатки на полях тієї верстки сторінки, що зараз намальована (останній рендер виграє) */
const noteBoxCache = new Map<string, NoteBox[]>();
/** Нотатки на полях кожного полотна — коли полотно береться з кешу, вони мають бути ті самі */
const noteBoxesOfCanvas = new WeakMap<HTMLCanvasElement, NoteBox[]>();

function noteBoxCacheSet(key: string, boxes: NoteBox[]) {
  noteBoxCache.delete(key);
  noteBoxCache.set(key, boxes);
  while (noteBoxCache.size > 64) {
    const oldest = noteBoxCache.keys().next().value;
    if (oldest === undefined) break;
    noteBoxCache.delete(oldest);
  }
}

function highlightSignature(marks: PageHighlight[]): string {
  let h = 5381;
  for (const m of marks) {
    const s = `${m.area}${m.block}.${m.line}.${m.from}.${m.to}${m.strong ? '!' : ''}${m.kind ?? ''}${m.color ?? ''}${m.id ?? ''}${m.note ?? ''};`;
    for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  }
  return (h >>> 0).toString(36);
}

function inkSignature(ink: PageInk[]): string {
  let h = 5381;
  for (const s of ink) {
    const k = `${s.id}.${s.points.length}.${s.color}.${s.width};`;
    for (let i = 0; i < k.length; i++) h = ((h << 5) + h + k.charCodeAt(i)) | 0;
  }
  return (h >>> 0).toString(36);
}

/** Штрихи ручки: плавна лінія крізь точки (криві через середини відрізків), чорнило множиться з папером */
function drawInk(ctx: CanvasRenderingContext2D, ink: PageInk[] | undefined) {
  if (!ink || ink.length === 0) return;
  const W = PAGE_FRAME.canvasWidth;
  const H = PAGE_FRAME.canvasHeight;
  ctx.save();
  ctx.globalCompositeOperation = 'multiply';
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const s of ink) {
    const p = s.points;
    if (p.length < 4) continue;
    ctx.strokeStyle = s.color;
    ctx.lineWidth = s.width;
    ctx.beginPath();
    ctx.moveTo(p[0] * W, p[1] * H);
    for (let i = 2; i + 3 < p.length; i += 2) {
      ctx.quadraticCurveTo(p[i] * W, p[i + 1] * H, ((p[i] + p[i + 2]) / 2) * W, ((p[i + 1] + p[i + 3]) / 2) * H);
    }
    ctx.lineTo(p[p.length - 2] * W, p[p.length - 1] * H);
    ctx.stroke();
  }
  ctx.restore();
}

/** Де стоїть рядок тексту на сторінці — щоб знайти слово під курсором (pageTextPosAt) */
export interface PageLineBox {
  area: 'body' | 'note';
  block: number;
  line: number;
  /** Сирий рядок (зі стилями) */
  text: string;
  place: LinePlace;
  /** Рядкова коробка: верх і висота (логічні пікселі сторінки) */
  top: number;
  height: number;
  /** Шрифт рядка й міжлітерний інтервал — як під час малювання (від них залежить ширина) */
  font: string;
  letterSpacing: string;
  fonts: StyleFonts;
}

type LineRecorder = (box: Omit<PageLineBox, 'area' | 'block'>) => void;

/** Коробки рядків для кожної верстки сторінки (без масштабу й позначок: вони рядків не зсувають) */
const lineBoxCache = new Map<string, PageLineBox[]>();

function lineBoxCacheSet(key: string, boxes: PageLineBox[]) {
  lineBoxCache.delete(key);
  lineBoxCache.set(key, boxes);
  while (lineBoxCache.size > 64) {
    const oldest = lineBoxCache.keys().next().value;
    if (oldest === undefined) break;
    lineBoxCache.delete(oldest);
  }
}

/** Примітки внизу текстового блоку: коротка розділова лінія, під нею — дрібний текст. Місце під них уже враховано у верстці. */
function drawNotes(
  ctx: CanvasRenderingContext2D,
  notes: PageNote[],
  x: number,
  width: number,
  marksOf?: (note: number, line: number) => PageHighlight[] | undefined,
  record?: (note: number, box: Omit<PageLineBox, 'area' | 'block'>) => void
) {
  const total = notesBlockHeight(notes);
  if (total <= 0) return;
  const top = PAGE_FRAME.top + PAGE_FRAME.height - total;

  ctx.save();
  ctx.strokeStyle = 'rgba(50, 32, 16, 0.5)';
  ctx.lineWidth = 1.2;
  const ruleY = top + Math.round(PAGE_FRAME.noteRuleGap * 0.5);
  ctx.beginPath();
  ctx.moveTo(x, ruleY);
  ctx.lineTo(x + PAGE_FRAME.noteRuleWidth, ruleY);
  ctx.stroke();

  ctx.font = PAGE_FRAME.fontNote;
  ctx.fillStyle = '#1a0f07';
  ctx.textAlign = 'left';
  let y = top + PAGE_FRAME.noteRuleGap;
  const notePx = pxOf(PAGE_FRAME.fontNote);
  notes.forEach((note, ni) => {
    if (ni > 0) y += PAGE_FRAME.noteParaGap;
    note.lines.forEach((line, li) => {
      const base = y + PAGE_FRAME.noteLineHeight * PAGE_FRAME.baselineRatio;
      // як і в основному тексті: останній рядок примітки не розтягується
      const isLast = li === note.lines.length - 1;
      const place: LinePlace = isLast ? { x } : { x, justifyWidth: width };
      const marks = marksOf?.(ni, li);
      drawMarks(ctx, line, marks, place, base, notePx, NOTE_FONTS);
      if (isLast) fillRich(ctx, line, x, base, 'left', NOTE_FONTS);
      else drawJustifiedLine(ctx, line, x, base, width, NOTE_FONTS);
      drawLineMarks(ctx, line, marks, place, base, notePx, NOTE_FONTS);
      record?.(ni, {
        line: li,
        text: line,
        place,
        top: y,
        height: PAGE_FRAME.noteLineHeight,
        font: PAGE_FRAME.fontNote,
        letterSpacing: '0px',
        fonts: NOTE_FONTS,
      });
      y += PAGE_FRAME.noteLineHeight;
    });
  });
  ctx.restore();
}

/** Малює текстовий елемент і повертає нове значення y (верх наступної коробки). */
function drawTextItem(
  ctx: CanvasRenderingContext2D,
  item: RenderPageItem,
  x: number,
  startY: number,
  width: number,
  marksOf?: (line: number) => PageHighlight[] | undefined,
  record?: LineRecorder
): number {
  const isHeading = !!item.isHeading;
  const lh = isHeading ? PAGE_FRAME.lineHeightHeading : PAGE_FRAME.lineHeightNormal;
  const baseline = lh * PAGE_FRAME.baselineRatio;
  const lines = item.lines || [];
  let y = startY + (item.spaceBefore ?? 0);
  const align = isHeading ? 'center' : item.align || (item.centered ? 'center' : undefined);
  const fontPx = pxOf(isHeading ? PAGE_FRAME.fontHeading : PAGE_FRAME.fontNormal);

  const font = isHeading ? PAGE_FRAME.fontHeading : PAGE_FRAME.fontNormal;
  ctx.font = font;
  ctx.fillStyle = isHeading ? '#150c06' : '#0d0703';

  if (align) {
    const letterSpacing = isHeading ? '0.6px' : '0px';
    if (isHeading) (ctx as any).letterSpacing = letterSpacing;
    const anchorX = align === 'right' ? x + width : align === 'left' ? x : x + width / 2;
    lines.forEach((line, i) => {
      const place: LinePlace = { x: anchorX, align };
      const marks = marksOf?.(i);
      drawMarks(ctx, line, marks, place, y + baseline, fontPx, BODY_FONTS);
      fillRich(ctx, line, anchorX, y + baseline, align);
      drawLineMarks(ctx, line, marks, place, y + baseline, fontPx, BODY_FONTS);
      record?.({ line: i, text: line, place, top: y, height: lh, font, letterSpacing, fonts: BODY_FONTS });
      y += lh;
    });
    (ctx as any).letterSpacing = '0px';
    ctx.textAlign = 'left';
  } else {
    ctx.textAlign = 'left';
    const lastIsEnd = item.endsParagraph !== false;
    for (let i = 0; i < lines.length; i++) {
      const indent = i === 0 && item.indentFirst ? PAGE_FRAME.indent : 0;
      const isLast = i === lines.length - 1;
      const by = y + baseline;
      const flush = isLast && lastIsEnd;
      const place: LinePlace = flush ? { x: x + indent } : { x: x + indent, justifyWidth: width - indent };
      const marks = marksOf?.(i);
      drawMarks(ctx, lines[i], marks, place, by, fontPx, BODY_FONTS);
      if (flush) fillRich(ctx, lines[i], x + indent, by);
      else drawJustifiedLine(ctx, lines[i], x + indent, by, width - indent);
      drawLineMarks(ctx, lines[i], marks, place, by, fontPx, BODY_FONTS);
      record?.({ line: i, text: lines[i], place, top: y, height: lh, font, letterSpacing: '0px', fonts: BODY_FONTS });
      y += lh;
    }
  }

  return y + (item.spaceAfter ?? (isHeading ? PAGE_FRAME.headingSpaceAfter : PAGE_FRAME.paragraphGap));
}

function drawRunningHead(ctx: CanvasRenderingContext2D, text: string, x: number, width: number) {
  if (!text) return;
  const full = text.toLocaleUpperCase('uk');
  ctx.save();
  ctx.font = '500 15px "Literata", Georgia, serif';
  (ctx as any).letterSpacing = '2px';
  ctx.fillStyle = 'rgba(50, 32, 16, 0.5)';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  let t = full;
  let n = full.length;
  while (n > 4 && ctx.measureText(t).width > width) {
    n--;
    t = full.slice(0, n).trimEnd() + '…';
  }
  ctx.fillText(t, x + width / 2, 66);
  ctx.restore();
}

function drawFolio(ctx: CanvasRenderingContext2D, pageNum: number, x: number, width: number) {
  ctx.save();
  ctx.font = '500 17px "Literata", Georgia, serif';
  ctx.fillStyle = 'rgba(50, 32, 16, 0.78)';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.fillText(String(pageNum), x + width / 2, PAGE_FRAME.canvasHeight - 58);
  ctx.restore();
}

export function getRenderedPageCanvas(
  page: RenderBookPage | undefined,
  pageNum: number,
  title: string,
  isLeft: boolean,
  _totalPages = 0,
  onImageReady?: () => void,
  /** Знайдене пошуком і позначки читача (маркер, підкреслення, закреслення) на цій сторінці */
  highlights?: PageHighlight[],
  /** Штрихи ручки на цій сторінці */
  ink?: PageInk[]
): HTMLCanvasElement {
  const hl = highlights && highlights.length > 0 ? highlights : null;
  const inkHere = ink && ink.length > 0 ? ink : null;
  const layoutKey = layoutKeyOf(page, pageNum, title, isLeft);
  const cacheKey =
    `p${LAYOUT_VERSION}_s${getRenderScale()}_${layoutKey}` +
    (hl ? `_h${highlightSignature(hl)}` : '') +
    (inkHere ? `_i${inkSignature(inkHere)}` : '');
  const cached = cacheGet(cacheKey);
  if (cached) {
    noteBoxCacheSet(layoutKey, noteBoxesOfCanvas.get(cached) ?? []);
    return cached;
  }
  const boxes: PageLineBox[] = [];
  let marks: Map<string, PageHighlight[]> | null = null;
  if (hl) {
    marks = new Map();
    for (const m of hl) {
      const key = `${m.area}:${m.block}:${m.line}`;
      const list = marks.get(key);
      if (list) list.push(m);
      else marks.set(key, [m]);
    }
  }

  const { canvas, ctx } = createPageCanvas(isLeft);
  const items = page?.items ?? [];
  const isBlank = items.length === 0;
  const isSingleImage = items.length === 1 && items[0].type === 'image';
  const opensChapter = items[0]?.type === 'text' && !!items[0].isHeading;

  const paddingX = isLeft ? PAGE_FRAME.leftMarginOuter : PAGE_FRAME.leftMarginInner;
  let y = PAGE_FRAME.top;

  // Колонтитул: ліворуч — назва книги, праворуч — назва розділу. Без нього: початок розділу, ілюстрація, порожня.
  if (!isBlank && !isSingleImage && !opensChapter) {
    const headText = isLeft ? title || 'OVID READER' : page?.head || title || 'OVID READER';
    drawRunningHead(ctx, headText, paddingX, PAGE_FRAME.width);
  }

  for (let bi = 0; bi < items.length; bi++) {
    const item = items[bi];
    if (item.type === 'image' && item.dataUrl && item.w && item.h) {
      let img = lruGet(globalImageCache, item.dataUrl);
      if (!img) {
        img = new Image();
        img.src = item.dataUrl;
        lruSet(globalImageCache, item.dataUrl, img, MAX_CACHED_IMAGES);
      }
      // Одна картинка може стояти на двох сторінках (розворот): кожна сторінка підписується на завантаження
      // сама, інакше друга лишалась порожньою, бо скидався кеш лише тієї, що створила Image.
      if (!img.complete) {
        img.addEventListener(
          'load',
          () => {
            persistentCanvasCache.delete(cacheKey);
            onImageReady?.();
          },
          { once: true }
        );
      }

      // Картинка на розворот: ця сторінка малює лише свою половину. Усю картинку (item.w × item.h)
      // центровано на розвороті шириною в два аркуші; ліва сторінка бачить її ліву частину, права — праву.
      // Обрізана картинка: показуємо лише прямокутник `crop` (поля полотна відкинуто), а розміри `w`/`h` — його розміри
      const src = item.crop || { x: 0, y: 0, w: img.naturalWidth, h: img.naturalHeight };

      if (item.spread) {
        if (img.complete && img.naturalWidth > 0) {
          const sheetW = PAGE_FRAME.canvasWidth;
          const x0 = (2 * sheetW - item.w) / 2; // ліва межа картинки в координатах розвороту
          const y0 = (PAGE_FRAME.canvasHeight - item.h) / 2;
          const k = item.w / src.w; // аркушних пікселів на піксель картинки
          const isLeftHalf = item.spread === 'left';
          // у координатах розвороту ця сторінка займає [0, sheetW] (ліва) або [sheetW, 2·sheetW] (права)
          const dx = isLeftHalf ? x0 : 0;
          const dw = isLeftHalf ? sheetW - x0 : x0 + item.w - sheetW;
          const sx = isLeftHalf ? 0 : (sheetW - x0) / k;
          if (dw > 0) {
            ctx.save();
            ctx.globalCompositeOperation = 'multiply';
            ctx.imageSmoothingEnabled = true;
            ctx.imageSmoothingQuality = 'high';
            ctx.drawImage(img, src.x + sx, src.y, dw / k, src.h, dx, y0, dw, item.h);
            ctx.restore();
          }
        }
        continue;
      }

      const bleed = isSingleImage && item.fullBleed;
      const drawX = bleed ? (PAGE_FRAME.canvasWidth - item.w) / 2 : paddingX + (PAGE_FRAME.width - item.w) / 2;
      const drawY = bleed
        ? (PAGE_FRAME.canvasHeight - item.h) / 2
        : isSingleImage
          ? PAGE_FRAME.top + (PAGE_FRAME.height - item.h) / 2
          : y;

      if (img.complete && img.naturalWidth > 0) {
        ctx.save();
        ctx.globalCompositeOperation = 'multiply';
        // Сторінка PDF зменшується майже вдвічі: без високої якості згладжування текст виходить «драбинкою»
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        if (item.crop) ctx.drawImage(img, src.x, src.y, src.w, src.h, drawX, drawY, item.w, item.h);
        else ctx.drawImage(img, drawX, drawY, item.w, item.h);
        ctx.restore();
      }
      y = drawY + item.h + 14;
    } else if (item.type === 'text' && item.lines) {
      y = drawTextItem(
        ctx,
        item,
        paddingX,
        y,
        PAGE_FRAME.width,
        marks ? (li) => marks!.get(`body:${bi}:${li}`) : undefined,
        (box) => boxes.push({ ...box, area: 'body', block: bi })
      );
    }
  }

  if (page?.notes && page.notes.length > 0) {
    drawNotes(
      ctx,
      page.notes,
      paddingX,
      PAGE_FRAME.width,
      marks ? (ni, li) => marks!.get(`note:${ni}:${li}`) : undefined,
      (ni, box) => boxes.push({ ...box, area: 'note', block: ni })
    );
  }

  // Номер сторінки — просто число, по центру текстового блоку. Без номера: порожні сторінки й ілюстрації.
  if (!isBlank && !isSingleImage) {
    drawFolio(ctx, pageNum, paddingX, PAGE_FRAME.width);
  }

  // Нотатки читача на полях — біля рядків, до яких вони
  const noteBoxes = drawMarginNotes(ctx, hl, boxes, isLeft);
  noteBoxesOfCanvas.set(canvas, noteBoxes);
  noteBoxCacheSet(layoutKey, noteBoxes);

  // Ручка — поверх усього: її могли провести й по полях, і по ілюстрації
  drawInk(ctx, inkHere ?? undefined);

  lineBoxCacheSet(layoutKey, boxes);
  cacheSet(cacheKey, canvas);
  return canvas;
}

function layoutKeyOf(page: RenderBookPage | undefined, pageNum: number, title: string, isLeft: boolean): string {
  return `${pageNum}_${isLeft ? 'L' : 'R'}_${pageSignature(page, title)}`;
}

/** Нотатка на полях під точкою (x, y) у логічних пікселях сторінки; null — там немає нотатки */
export function pageNoteAt(
  page: RenderBookPage | undefined,
  pageIndex: number,
  title: string,
  isLeft: boolean,
  x: number,
  y: number
): string | null {
  const boxes = noteBoxCache.get(layoutKeyOf(page, pageIndex + 1, title, isLeft));
  return boxes?.find((b) => x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h)?.id ?? null;
}

let measureContext: CanvasRenderingContext2D | null = null;

/**
 * Слово під курсором: точка (x, y) у логічних пікселях сторінки → рядок і межа між символами в його пошуковому
 * тексті (як у PageHighlight). Поза рядками — найближчий рядок, щоб виділення не обривалося на полях.
 * null — на сторінці немає тексту. pageIndex — від 0 (номер сторінки на ній — pageIndex + 1).
 */
export function pageTextPosAt(
  page: RenderBookPage | undefined,
  pageIndex: number,
  title: string,
  isLeft: boolean,
  x: number,
  y: number
): TextPos | null {
  const key = layoutKeyOf(page, pageIndex + 1, title, isLeft);
  let boxes = lineBoxCache.get(key);
  if (!boxes) {
    getRenderedPageCanvas(page, pageIndex + 1, title, isLeft);
    boxes = lineBoxCache.get(key);
  }
  const candidates = (boxes ?? []).filter((b) => lineSearchText(b.text).raw.length > 0);
  if (candidates.length === 0) return null;
  let best = candidates[0];
  let bestDist = Infinity;
  for (const b of candidates) {
    const d = y < b.top ? b.top - y : y > b.top + b.height ? y - (b.top + b.height) : 0;
    if (d < bestDist) {
      bestDist = d;
      best = b;
    }
  }
  measureContext ??= document.createElement('canvas').getContext('2d');
  const ctx = measureContext;
  if (!ctx) return null;
  const { raw } = lineSearchText(best.text);
  const n = raw.length;
  ctx.font = best.font;
  (ctx as any).letterSpacing = best.letterSpacing;
  // межі між символами: k = 0…n (n — після останнього)
  const xAt = (k: number) => lineXAt(ctx, best.text, k < n ? raw[k] : raw[n - 1] + 1, best.place, best.fonts);
  let lo = 0;
  let hi = n;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (xAt(mid) < x) lo = mid + 1;
    else hi = mid;
  }
  if (lo > 0 && x - xAt(lo - 1) < xAt(lo) - x) lo--;
  const onLine = bestDist === 0 && x >= xAt(0) - 6 && x <= xAt(n) + 6;
  (ctx as any).letterSpacing = '0px';
  return { page: pageIndex, area: best.area, block: best.block, line: best.line, char: lo, onLine };
}

/* ───────────────────────── зміст ───────────────────────── */

export function getRenderedTocCanvas(
  tocItems: TocItem[],
  pageNum: number,
  isLeft: boolean,
  tocTitleText = 'З М І С Т',
  hoveredRowIndex: number | null = null
): HTMLCanvasElement {
  const { startIndex, maxItems, topOffset } = getTocPageInfo(pageNum);
  const visibleSlice = tocItems.slice(startIndex, startIndex + maxItems);
  const tocFingerprint = visibleSlice.map((t) => `${t.id}:${t.pageNumber ?? ''}:${t.isDivider ? '1' : '0'}`).join('|');
  const cacheKey = `toc_v${LAYOUT_VERSION}_s${getRenderScale()}_p${pageNum}_${isLeft ? 'L' : 'R'}_${tocTitleText}_hov${hoveredRowIndex}_${tocFingerprint}`;

  const cached = cacheGet(cacheKey);
  if (cached) return cached;

  const { canvas, ctx } = createPageCanvas(isLeft);
  const cw = PAGE_FRAME.canvasWidth;
  const ch = PAGE_FRAME.canvasHeight;

  const paddingX = isLeft ? PAGE_FRAME.leftMarginOuter : PAGE_FRAME.leftMarginInner;
  const contentWidth = PAGE_FRAME.width;
  const rowHeight = TOC_LAYOUT.rowHeight;

  if (pageNum === 1 && isLeft) {
    ctx.font = '700 31px "Cinzel", Georgia, serif';
    ctx.fillStyle = '#2b1c11';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(tocTitleText, cw / 2, 95);

    ctx.strokeStyle = 'rgba(50, 32, 16, 0.35)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(cw / 2 - 130, 120);
    ctx.lineTo(cw / 2 + 130, 120);
    ctx.stroke();
  }

  if (tocItems.length === 0 && pageNum === 1 && isLeft) {
    ctx.font = 'italic 22px "Literata", Georgia, serif';
    ctx.fillStyle = 'rgba(60, 40, 20, 0.6)';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('Зміст відсутній', cw / 2, 300);
  }

  visibleSlice.forEach((item, idx) => {
    const y = topOffset + idx * rowHeight;
    const isDivider = item.isDivider ?? isTocDivider(item.label);

    if (hoveredRowIndex === idx) {
      ctx.save();
      ctx.fillStyle = 'rgba(65, 42, 18, 0.08)';
      ctx.strokeStyle = 'rgba(65, 42, 18, 0.18)';
      ctx.lineWidth = 1;
      const boxX = paddingX - 12;
      const boxY = y - rowHeight / 2 + 3;
      const boxW = contentWidth + 24;
      const boxH = rowHeight - 6;
      const radius = 6;

      ctx.beginPath();
      if ((ctx as any).roundRect) {
        (ctx as any).roundRect(boxX, boxY, boxW, boxH, radius);
      } else {
        ctx.rect(boxX, boxY, boxW, boxH);
      }
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }

    ctx.textBaseline = 'middle';

    if (isDivider) {
      ctx.textAlign = 'center';
      ctx.font = '700 21px "Cinzel", "Literata", Georgia, serif';
      ctx.fillStyle = '#4a321f';

      const displayLabel = item.label.trim();
      const centerX = paddingX + contentWidth / 2;
      ctx.fillText(displayLabel, centerX, y);

      const textWidth = ctx.measureText(displayLabel).width;
      const lineLen = 42;
      const gap = 18;
      ctx.strokeStyle = 'rgba(80, 50, 25, 0.28)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(centerX - textWidth / 2 - gap - lineLen, y);
      ctx.lineTo(centerX - textWidth / 2 - gap, y);
      ctx.moveTo(centerX + textWidth / 2 + gap, y);
      ctx.lineTo(centerX + textWidth / 2 + gap + lineLen, y);
      ctx.stroke();
    } else {
      const pageStr = item.pageNumber ? String(item.pageNumber) : '';

      ctx.textAlign = 'right';
      ctx.font = '600 20px "Cinzel", Georgia, serif';
      ctx.fillStyle = '#6a4e32';
      const pageNumWidth = pageStr ? ctx.measureText(pageStr).width + 12 : 0;
      if (pageStr) {
        ctx.fillText(pageStr, paddingX + contentWidth, y);
      }

      ctx.textAlign = 'left';
      ctx.font = '500 22px "Literata", Georgia, serif';
      ctx.fillStyle = '#1b120c';

      let label = item.label;
      const maxTextWidth = contentWidth - pageNumWidth - 25;
      while (ctx.measureText(label).width > maxTextWidth && label.length > 5) {
        label = label.slice(0, -4) + '...';
      }
      ctx.fillText(label, paddingX, y);

      if (pageStr) {
        const textWidth = ctx.measureText(label).width;
        const dotStartX = paddingX + textWidth + 12;
        const dotEndX = paddingX + contentWidth - pageNumWidth - 8;

        ctx.fillStyle = 'rgba(80, 50, 25, 0.3)';
        ctx.font = '400 16px "Literata", Georgia, serif';
        let dx = dotStartX;
        while (dx < dotEndX) {
          ctx.fillText('.', dx, y);
          dx += 12;
        }
      }
    }
  });

  // Номера на сторінках змісту немає. Натомість — стрілка «далі», якщо зміст триває на наступній сторінці.
  if (startIndex + maxItems < tocItems.length) {
    const edge = paddingX + contentWidth;
    const cy = ch - 62;
    ctx.save();
    ctx.strokeStyle = 'rgba(50, 32, 16, 0.55)';
    ctx.lineWidth = 2;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(edge - 38, cy);
    ctx.lineTo(edge, cy);
    ctx.moveTo(edge - 11, cy - 8);
    ctx.lineTo(edge, cy);
    ctx.lineTo(edge - 11, cy + 8);
    ctx.stroke();
    ctx.restore();
  }

  cacheSet(cacheKey, canvas);
  return canvas;
}

/* ───────────────────────── верстка тексту ───────────────────────── */

const SOFT_HYPHEN = '\u00AD';
const NBSP = '\u00A0';

type Hyphenator = (word: string) => number[];

function makeHyphenator(sync: (text: string, opts?: { hyphenChar?: string; minWordLength?: number }) => string): Hyphenator {
  return (word: string) => {
    let out: string;
    try {
      out = sync(word, { hyphenChar: SOFT_HYPHEN, minWordLength: 7 });
    } catch {
      return [];
    }
    const cuts: number[] = [];
    let n = 0;
    for (const ch of out) {
      if (ch === SOFT_HYPHEN) cuts.push(n);
      else n += ch.length;
    }
    return cuts;
  };
}

const hyphenatorUk = makeHyphenator(hyphenateUk);
const hyphenatorEn = makeHyphenator(hyphenateEn);

/** Короткі слова, які не можна лишати в кінці рядка (в, у, з, на, до, не…) */
const GLUE_RE = /(?<![\p{L}\p{N}’'\-])(\p{L}|до|на|за|по|не|ні|чи|та|із|зі)(?![\p{L}\p{N}’'\-])[ \t]+/giu;

function normalizeText(raw: string): string {
  let t = raw.replace(/[ \t\r\n\f\v]+/g, ' ').trim();
  t = t.replace(/\u00A0{2,}/g, ' '); // NBSP-«відступи» з EPUB
  t = t.replace(GLUE_RE, `$1${NBSP}`);
  t = t.replace(/ ([—–])(?= )/g, `${NBSP}$1`); // тире не лишається на початку рядка
  return t;
}

/** Ділить слово (можливо, стилізований токен) по індексу в самому слові; обидві половини лишаються самодостатніми. */
function splitToken(token: string, cut: number): [string, string] {
  const { core, style } = unwrapStyled(token);
  return [wrapStyled(core.slice(0, cut), style), wrapStyled(core.slice(cut), style)];
}

/** Найкраща позиція переносу в слові, щоб префікс + «-» вмістився в room. 0 = перенести неможливо. */
function findHyphenCut(word: string, room: number, measure: (s: string) => number, hyphenate: Hyphenator): number {
  // слово з маркером примітки не переносимо: маркер — окремий сегмент того самого токена
  if (hasNoteMarker(word)) return 0;
  const { core: plain, style } = unwrapStyled(word);
  const base = plain.lastIndexOf(NBSP) + 1;
  const core = plain.slice(base);
  if (core.length < 7) return 0;
  const cuts = hyphenate(core);
  let best = 0;
  for (const c of cuts) {
    if (c < 2 || core.length - c < 3) continue;
    if (measure(wrapStyled(plain.slice(0, base + c), style) + '-') <= room) best = base + c;
  }
  return best;
}

/** Жадібне розбиття на рядки з переносами. Повертає рядки; перенесені слова закінчуються на «-». */
export function breakIntoLines(
  tokens: string[],
  firstLineWidth: number,
  width: number,
  measure: (s: string) => number,
  hyphenate: Hyphenator | null
): string[] {
  const toks = tokens.slice();
  const lines: string[] = [];
  const spaceW = measure(' ');
  let cur: string[] = [];
  let curW = 0;
  let avail = firstLineWidth;
  let i = 0;
  let guard = 0;
  let hyphRun = 0; // скільки рядків поспіль закінчились переносом

  while (i < toks.length && guard++ < 100000) {
    const word = toks[i];
    const ww = measure(word);
    const need = cur.length ? curW + spaceW + ww : ww;

    if (need <= avail) {
      cur.push(word);
      curW = need;
      i++;
      continue;
    }

    // Переносимо лише тоді, коли без переносу рядок вийшов би надто розрідженим,
    // і не більше двох переносів поспіль (інакше правий край рясніє дефісами).
    if (hyphenate && hyphRun < 2) {
      const slack = avail - curW;
      const gaps = cur.length - 1;
      const loose = gaps < 1 ? slack > avail * 0.15 : slack / gaps > spaceW * 0.9;
      const room = avail - (cur.length ? curW + spaceW : 0);
      const cut = loose ? findHyphenCut(word, room, measure, hyphenate) : 0;
      if (cut > 0) {
        const [head, tail] = splitToken(word, cut);
        cur.push(head + '-');
        lines.push(cur.join(' '));
        cur = [];
        curW = 0;
        avail = width;
        hyphRun++;
        toks[i] = tail;
        continue;
      }
    }

    if (cur.length) {
      lines.push(cur.join(' '));
      cur = [];
      curW = 0;
      avail = width;
      hyphRun = 0;
      continue; // те саме слово — на новий рядок
    }

    // Слово з маркером примітки довше за рядок (не буває на практиці) — лишаємо як є
    if (hasNoteMarker(word)) {
      lines.push(word);
      avail = width;
      i++;
      continue;
    }

    // Слово довше за рядок і без переносів — ріжемо за символами
    const { core: wcore, style: wstyle } = unwrapStyled(word);
    let k = wcore.length;
    while (k > 1 && measure(wrapStyled(wcore.slice(0, k), wstyle) + '-') > avail) k--;
    lines.push(wrapStyled(wcore.slice(0, k), wstyle) + '-');
    avail = width;
    hyphRun++;
    toks[i] = wrapStyled(wcore.slice(k), wstyle);
  }

  if (cur.length) lines.push(cur.join(' '));
  return lines;
}

const LETTER_RUN = /^[\p{L}’'ʼ]+$/u;

/** Дозволені місця переносу всередині токена (індекси в самому слові, після яких його можна розірвати). */
function allowedCuts(token: string, hyphenate: Hyphenator | null, width: number, measure: (s: string) => number): number[] {
  const { core, style } = unwrapStyled(token);
  const set = new Set<number>();
  if (hyphenate && core.length >= 7) {
    for (const c of hyphenate(core)) {
      if (c >= 2 && core.length - c >= 3 && LETTER_RUN.test(core.slice(c - 2, c)) && LETTER_RUN.test(core.slice(c, c + 3))) {
        set.add(c);
      }
    }
  }
  // Токен ширший за колонку (URL тощо) — ріжемо за символами
  const limit = width * 0.9;
  let pos = 0;
  let guard = 0;
  while (guard++ < 50 && measure(wrapStyled(core.slice(pos), style)) > limit) {
    let k = core.length - pos;
    while (k > 1 && measure(wrapStyled(core.slice(pos, pos + k), style) + '-') > limit) k--;
    if (pos + k >= core.length) break;
    pos += k;
    set.add(pos);
  }
  return Array.from(set).sort((a, b) => a - b);
}

interface Atom {
  text: string;
  w: number;
  startsWord: boolean;
  endsWord: boolean;
}

/**
 * Оптимальне розбиття абзацу на рядки: мінімізує «розрідженість» усіх рядків одночасно
 * (як у TeX), а не жадібно рядок за рядком. Це прибирає «річки» й короткі рядки з величезними пробілами.
 * Переноси — додаткові точки розриву зі штрафом.
 */
export function breakOptimal(
  tokens: string[],
  firstLineWidth: number,
  width: number,
  measure: (s: string) => number,
  hyphenate: Hyphenator | null
): string[] {
  if (tokens.length === 0) return [];

  const atoms: Atom[] = [];
  for (const token of tokens) {
    // токен із маркером примітки («Пейшенс¹») — одне неподільне ціле: без переносів усередині
    if (hasNoteMarker(token)) {
      atoms.push({ text: token, w: measure(token), startsWord: true, endsWord: true });
      continue;
    }
    const { core, style } = unwrapStyled(token);
    const cuts = allowedCuts(token, hyphenate, width, measure);
    let prev = 0;
    const bounds = [...cuts, core.length];
    bounds.forEach((b, idx) => {
      const text = wrapStyled(core.slice(prev, b), style);
      atoms.push({ text, w: measure(text), startsWord: idx === 0, endsWord: idx === bounds.length - 1 });
      prev = b;
    });
  }

  const n = atoms.length;
  const spaceW = measure(' ');
  const hyphW = measure('-');
  const stretchW = spaceW * 0.5;
  const shrinkW = spaceW * 0.3;
  const HYPHEN_PENALTY = 2500;
  const MAX_BADNESS = 1e5;
  const OVERFLOW_DEMERITS = 10 * Math.pow(1 + MAX_BADNESS, 2);

  const best = new Array<number>(n + 1).fill(Infinity);
  const prevIdx = new Array<number>(n + 1).fill(-1);
  best[0] = 0;

  for (let i = 0; i < n; i++) {
    if (best[i] === Infinity) continue;
    const avail = i === 0 ? firstLineWidth : width;
    let natural = 0;
    let gaps = 0;

    for (let j = i + 1; j <= n; j++) {
      const a = atoms[j - 1];
      if (j - 1 > i && a.startsWord) {
        natural += spaceW;
        gaps++;
      }
      natural += a.w;

      const hyphenated = !a.endsWord;
      const lineW = natural + (hyphenated ? hyphW : 0);

      // Навіть із максимальним стисненням пробілів уже не влазить — далі тільки гірше
      if (lineW - gaps * shrinkW > avail && j - 1 > i) break;

      let demerits: number;
      const extra = avail - lineW;

      if (j === n) {
        // Останній рядок абзацу не розтягується
        if (extra >= 0) demerits = 0;
        else if (gaps > 0 && extra / (gaps * shrinkW) >= -1) demerits = Math.pow(1 + 100 * Math.pow(Math.abs(extra / (gaps * shrinkW)), 3), 2);
        else if (gaps === 0) demerits = OVERFLOW_DEMERITS;
        else continue;
      } else if (gaps === 0) {
        // Одне слово (чи склад) на весь рядок посеред абзацу — розтягувати нічим, тож оцінюємо
        // як рядок з одним пробілом. Раніше тут була фіксована ціна, нижча за стелю badness,
        // і алгоритм охоче лишав «Моє» / «Про» самотніми рядками замість трохи ширших пробілів.
        if (extra < 0) demerits = OVERFLOW_DEMERITS;
        else {
          const badness = Math.min(MAX_BADNESS, 100 * Math.pow(extra / stretchW, 3));
          demerits = Math.pow(1 + badness, 2);
        }
      } else {
        const r = extra >= 0 ? extra / (gaps * stretchW) : extra / (gaps * shrinkW);
        if (r < -1) continue;
        // Стеля висока, щоб дуже розріджений рядок («і м’якшим» на всю ширину) був помітно гіршим
        // за помірно розріджений, а не коштував стільки ж.
        const badness = Math.min(MAX_BADNESS, 100 * Math.pow(Math.abs(r), 3));
        demerits = Math.pow(1 + badness, 2);
      }
      if (hyphenated) demerits += HYPHEN_PENALTY;

      const total = best[i] + demerits;
      if (total < best[j]) {
        best[j] = total;
        prevIdx[j] = i;
      }
    }
  }

  // запасний варіант, якщо DP не знайшов шляху (не мало б траплятись)
  if (best[n] === Infinity) return breakIntoLines(tokens, firstLineWidth, width, measure, hyphenate);

  const breaks: number[] = [];
  for (let j = n; j > 0; j = prevIdx[j]) breaks.push(j);
  breaks.reverse();

  const lines: string[] = [];
  let start = 0;
  for (const end of breaks) {
    let text = '';
    for (let k = start; k < end; k++) {
      if (k > start && atoms[k].startsWord) text += ' ';
      text += atoms[k].text;
    }
    if (!atoms[end - 1].endsWord) text += '-';
    lines.push(text);
    start = end;
  }
  return lines;
}

const BODY_MEASURE_FONTS: StyleFonts = {
  normal: PAGE_FRAME.fontMeasureNormal,
  italic: PAGE_FRAME.fontItalic,
  bold: PAGE_FRAME.fontBold,
  boldItalic: PAGE_FRAME.fontBoldItalic,
  note: PAGE_FRAME.fontMarker,
};
const HEADING_MEASURE_FONTS: StyleFonts = {
  normal: PAGE_FRAME.fontMeasureHeading,
  italic: PAGE_FRAME.fontMeasureHeading,
  bold: PAGE_FRAME.fontMeasureHeading,
  boldItalic: PAGE_FRAME.fontMeasureHeading,
  note: PAGE_FRAME.fontMeasureHeading,
};

/** Збирає сторінки з абзаців: відступи, переноси, контроль вдів/сиріт, заголовки. */
export class PageBuilder {
  pages: RenderBookPage[] = [];
  items: RenderPageItem[] = [];
  used = 0;
  head = '';
  private pageHead = '';
  private afterHeading = false;
  /** Примітки до рядків поточної сторінки: їхнє місце внизу вже враховано в `used` */
  private pageNotes: PageNote[] = [];
  private noteCache = new Map<string, PageNote>();

  constructor(private measureWithFont: (font: string, s: string) => number) {}

  startSpine() {
    this.flush();
    this.head = '';
    this.afterHeading = false;
  }

  flush() {
    if (this.items.length > 0) {
      const page: RenderBookPage = { items: this.items, head: this.pageHead, v: LAYOUT_VERSION };
      if (this.pageNotes.length > 0) page.notes = this.pageNotes;
      this.pages.push(page);
    }
    this.items = [];
    this.pageNotes = [];
    this.used = 0;
  }

  /** Наступний вміст починається з лівої сторінки (парний індекс); за потреби — порожня сторінка перед ним. */
  alignToLeftPage() {
    this.flush();
    if (this.pages.length % 2 !== 0) this.pages.push({ items: [], head: '', v: LAYOUT_VERSION });
  }

  /**
   * Титульна сторінка, як у друкованій книзі: окремий аркуш. Лицьовий бік — права сторінка (непарний індекс),
   * тож за потреби спершу вставляємо порожню; зворот аркуша (лівa сторінка наступного розвороту) чистий.
   */
  pushRectoPage(item: RenderPageItem) {
    this.flush();
    if (this.pages.length % 2 === 0) this.pages.push({ items: [], head: '', v: LAYOUT_VERSION });
    this.pages.push({ items: [item], head: '', v: LAYOUT_VERSION });
    this.pages.push({ items: [], head: '', v: LAYOUT_VERSION }); // зворот
  }

  /** Наступна сторінка — права (непарний індекс): за потреби спершу порожня ліва. Титул чи присвята не лягають на зворот. */
  startOnRecto() {
    this.flush();
    if (this.pages.length % 2 === 0) this.pages.push({ items: [], head: '', v: LAYOUT_VERSION });
  }

  /** Аркуш закінчено: його зворот (наступна ліва сторінка) лишається чистим, наступний вміст іде на новий аркуш. */
  endLeaf() {
    this.flush();
    const last = this.pages[this.pages.length - 1];
    if (last && last.items.length > 0 && this.pages.length % 2 === 0) {
      this.pages.push({ items: [], head: '', v: LAYOUT_VERSION });
    }
  }

  pushWholePage(item: RenderPageItem) {
    this.flush();
    this.pages.push({ items: [item], head: '', v: LAYOUT_VERSION });
  }

  /**
   * Заголовок, за яким одразу йде ілюстрація на всю сторінку («Map», «Illustrations»), не лишаємо самотнім на окремій
   * сторінці: картинка стає під ним, трохи зменшена, і сторінка на цьому закінчується.
   * false — не вийшло (на сторінці не лише заголовок або картинка вийшла б надто дрібною): тоді картинка йде окремою сторінкою.
   */
  addPlateUnderHeading(item: RenderPageItem): boolean {
    if (this.items.length !== 1 || !this.items[0].isHeading || !item.w || !item.h) return false;
    const room = PAGE_FRAME.height - this.used - 14;
    const k = Math.min(1, room / item.h);
    if (k < 0.7) return false;
    const h = Math.round(item.h * k);
    this.addBlock({ ...item, w: Math.round(item.w * k), h, isFullPage: false }, h + 14);
    this.flush();
    return true;
  }

  /**
   * Картинка на розворот: дві сторінки, ліва половина на лівій, права на правій. Лівими бувають
   * сторінки з парним індексом, тож за потреби спершу вставляємо порожню, щоб картинка не розірвалась між розворотами.
   */
  pushSpread(item: RenderPageItem) {
    this.alignToLeftPage();
    this.pages.push({ items: [{ ...item, spread: 'left' }], head: '', v: LAYOUT_VERSION });
    this.pages.push({ items: [{ ...item, spread: 'right' }], head: '', v: LAYOUT_VERSION });
  }

  addBlock(item: RenderPageItem, height: number) {
    if (this.items.length === 0) this.pageHead = this.head;
    this.items.push(item);
    this.used += height;
    this.afterHeading = false;
  }

  fitsOnPage(height: number) {
    return this.used + height <= PAGE_FRAME.height;
  }

  /** Порожній рядок між сценами (порожній абзац у джерелі). Угорі сторінки його не лишаємо. */
  addGap() {
    if (this.items.length === 0) return;
    const lh = PAGE_FRAME.lineHeightNormal;
    if (this.used + 3 * lh > PAGE_FRAME.height) {
      this.flush();
      return;
    }
    this.addBlock({ type: 'text', lines: [], spaceBefore: lh, spaceAfter: 0, endsParagraph: true }, lh);
    this.afterHeading = true; // після розриву сцени абзац без відступу
  }

  /** Відступ згори на кілька рядків (присвята й епіграф, які автор опускає порожніми абзацами). */
  addTopSpace(lines: number) {
    if (this.items.length > 0 || lines <= 0) return;
    const h = lines * PAGE_FRAME.lineHeightNormal;
    this.addBlock({ type: 'text', lines: [], spaceBefore: h, spaceAfter: 0, endsParagraph: true }, h);
  }

  /**
   * Примітка, набрана дрібним шрифтом на всю ширину сторінки (підпис — першим токеном). Та сама примітка набирається
   * один раз і далі повертається тим самим об'єктом: так на сторінці вона не повторюється, коли на неї кілька посилань.
   */
  private makeNote(input: NoteInput): PageNote {
    const key = `${input.label}\u0001${input.text}`;
    const cached = this.noteCache.get(key);
    if (cached) return cached;

    const text = normalizeText(input.text);
    const styled = hasStyles(text);
    const words = text
      .split(' ')
      .filter(Boolean)
      .map((t) => (styled ? normalizeToken(t) : t));
    const tokens = [wrapStyled(input.label, STYLE_NOTE), ...words];
    const measure = (s: string) => measureRich(s, NOTE_FONTS, this.measureWithFont);
    const isCyrillic = /[Ѐ-ӿ]/.test(stripStyles(text));
    let lines = breakOptimal(tokens, PAGE_FRAME.width, PAGE_FRAME.width, measure, isCyrillic ? hyphenatorUk : hyphenatorEn).map(
      mergeStyleRuns
    );
    if (lines.length > PAGE_FRAME.noteMaxLines) {
      lines = lines.slice(0, PAGE_FRAME.noteMaxLines);
      lines[lines.length - 1] = lines[lines.length - 1].replace(/-$/, '') + '…';
    }
    const note: PageNote = { lines };
    this.noteCache.set(key, note);
    return note;
  }

  /** Примітки для кожного рядка: скільки маркерів у рядку, стільки приміток (за порядком) з нього й береться. */
  private notesPerLine(lines: string[], notes?: NoteInput[]): PageNote[][] | undefined {
    if (!notes || notes.length === 0 || lines.length === 0) return undefined;
    const out: PageNote[][] = lines.map(() => []);
    let k = 0;
    lines.forEach((line, i) => {
      const n = countNotes(line);
      for (let j = 0; j < n && k < notes.length; j++) out[i].push(this.makeNote(notes[k++]));
    });
    // примітка, чий маркер загубився в розбитті, не пропадає: вона йде разом з останнім рядком
    while (k < notes.length) out[lines.length - 1].push(this.makeNote(notes[k++]));
    return out;
  }

  addText(rawText: string, tag: string, opts: { align?: 'center' | 'right'; notes?: NoteInput[] } = {}) {
    const isHeading = /^H[1-6]$/.test(tag);
    // у заголовках курсив і жирний не потрібні: вони й так набрані власним шрифтом
    const source = isHeading ? stripStyles(rawText) : rawText;
    const text = normalizeText(source);
    if (!text) return;

    const fonts: StyleFonts = isHeading ? HEADING_MEASURE_FONTS : BODY_MEASURE_FONTS;
    const measure = (s: string) => measureRich(s, fonts, this.measureWithFont);
    const styled = hasStyles(text);
    const plainText = styled ? stripStyles(text) : text;
    const tokens = text
      .split(' ')
      .filter(Boolean)
      .map((t) => (styled ? normalizeToken(t) : t));
    const isCyrillic = /[\u0400-\u04FF]/.test(plainText);
    const aligned = !isHeading && !!opts.align;
    const hyphenate = isHeading || aligned ? null : isCyrillic ? hyphenatorUk : hyphenatorEn;

    if (isHeading) {
      // <br> у заголовку («Розділ 1<br/>Історія з давніх-давен») — кожна частина з нового рядка,
      // між частинами порожній рядок.
      const parts = source.split('\n').map(normalizeText).filter(Boolean);
      const lines: string[] = [];
      parts.forEach((part, i) => {
        if (i > 0) lines.push('');
        lines.push(...breakIntoLines(part.split(' ').filter(Boolean), PAGE_FRAME.width, PAGE_FRAME.width, measure, null));
      });
      const lh = PAGE_FRAME.lineHeightHeading;
      const bodyLh = PAGE_FRAME.lineHeightNormal;

      let spaceBefore = this.items.length === 0 ? PAGE_FRAME.headingSpaceTop : PAGE_FRAME.headingSpaceBefore;
      let block = spaceBefore + lines.length * lh + PAGE_FRAME.headingSpaceAfter;

      // Заголовок не лишається внизу сторінки без хоча б двох рядків тексту після нього
      if (this.items.length > 0 && this.used + block + 2 * bodyLh > PAGE_FRAME.height) {
        this.flush();
        spaceBefore = PAGE_FRAME.headingSpaceTop;
        block = spaceBefore + lines.length * lh + PAGE_FRAME.headingSpaceAfter;
      }

      this.addBlock(
        { type: 'text', lines, isHeading: true, spaceBefore, spaceAfter: PAGE_FRAME.headingSpaceAfter, endsParagraph: true },
        block
      );
      if (/^H[1-3]$/.test(tag)) {
        this.head = text.replace(new RegExp(NBSP, 'g'), ' ').slice(0, 80);
        if (this.items.length === 1) this.pageHead = this.head;
      }
      this.afterHeading = true;
      return;
    }

    // Орнамент-розділювач сцен («* * *»)
    const isSceneBreak = /^([*•·~—–-]\s*){3,}$/.test(plainText);
    const lh = PAGE_FRAME.lineHeightNormal;

    if (isSceneBreak) {
      const half = Math.round(lh / 2);
      const block = half * 2 + lh;
      if (!this.fitsOnPage(block) && this.items.length > 0) this.flush();
      this.addBlock(
        { type: 'text', lines: [plainText], centered: true, endsParagraph: true, spaceBefore: half, spaceAfter: half },
        block
      );
      this.afterHeading = true; // після розділювача абзац теж без відступу
      return;
    }

    const startsWithIndent = !this.afterHeading && !aligned;
    const lines = aligned
      ? breakIntoLines(tokens, PAGE_FRAME.width, PAGE_FRAME.width, measure, null)
      : breakOptimal(
          tokens,
          startsWithIndent ? PAGE_FRAME.width - PAGE_FRAME.indent : PAGE_FRAME.width,
          PAGE_FRAME.width,
          measure,
          hyphenate
        );

    this.placeLines(lines, startsWithIndent, aligned ? opts.align : undefined, this.notesPerLine(lines, opts.notes));
  }

  /**
   * Рядки, які автор розділив <br> (вірші, адреси, вихідні дані): кожен рядок лишається окремим, без вирівнювання
   * по ширині й без відступу; надто довгий рядок переноситься. Усі рядки йдуть одним абзацом (одна пара «вдова/сирота»).
   */
  addLines(rawLines: string[], align: 'left' | 'center' | 'right' = 'left', notes?: NoteInput[]) {
    const measure = (s: string) => measureRich(s, BODY_MEASURE_FONTS, this.measureWithFont);
    const lines: string[] = [];
    for (const raw of rawLines) {
      const text = normalizeText(raw);
      if (!text) continue;
      const styled = hasStyles(text);
      const tokens = text
        .split(' ')
        .filter(Boolean)
        .map((t) => (styled ? normalizeToken(t) : t));
      lines.push(...breakIntoLines(tokens, PAGE_FRAME.width, PAGE_FRAME.width, measure, null));
    }
    if (lines.length === 0) return;
    this.placeLines(lines, false, align, this.notesPerLine(lines, notes));
  }

  /** Примітки сторінки з дописаними `add` (без повторів: одна примітка на сторінці — один раз) */
  private withNotes(current: PageNote[], add: PageNote[] | undefined): PageNote[] {
    if (!add || add.length === 0) return current;
    const extra = add.filter((n, i) => !current.includes(n) && add.indexOf(n) === i);
    return extra.length > 0 ? [...current, ...extra] : current;
  }

  /**
   * Розкладає готові рядки абзацу по сторінках: ≥2 рядки лишаються внизу й ≥2 переносяться (вдови, сироти).
   * Рядок із приміткою лягає на сторінку лише разом з нею: місце під примітки внизу враховується в `used`, тож рядок,
   * для якого не вистачає місця під його примітку, переходить на наступну сторінку.
   */
  private placeLines(lines: string[], startsWithIndent: boolean, align?: 'left' | 'center' | 'right', lineNotes?: PageNote[][]) {
    const lh = PAGE_FRAME.lineHeightNormal;
    // після переносу слово лишається набором самодостатніх шматків одного стилю — склеюємо їх
    lines = lines.map(mergeStyleRuns);

    let idx = 0;
    let safety = 0;
    while (idx < lines.length && safety++ < 10000) {
      const left = lines.length - idx;

      // скільки рядків уміщається на сторінці разом зі своїми примітками
      let fit = 0;
      let usedNow = this.used;
      let notesNow = this.pageNotes;
      while (idx + fit < lines.length) {
        const merged = this.withNotes(notesNow, lineNotes?.[idx + fit]);
        const extra = notesBlockHeight(merged) - notesBlockHeight(notesNow);
        if (usedNow + lh + extra > PAGE_FRAME.height) break;
        usedNow += lh + extra;
        notesNow = merged;
        fit++;
      }
      let take = Math.min(fit, left);

      if (take < left) {
        // потрібен розрив абзацу: ≥2 рядки лишаємо знизу, ≥2 переносимо
        if (left - take < 2) take = left - 2;
        if (idx === 0 && take < 2) take = 0;
        if (take < 0) take = 0;
      }

      if (take === 0) {
        if (this.items.length === 0) take = Math.max(1, Math.min(fit, left)); // порожня сторінка — не зациклюватись
        else {
          this.flush();
          continue;
        }
      }

      // примітки рядків, що лишились на цій сторінці
      let notesAfter = this.pageNotes;
      if (lineNotes) for (let k = idx; k < idx + take; k++) notesAfter = this.withNotes(notesAfter, lineNotes[k]);
      const notesDelta = notesBlockHeight(notesAfter) - notesBlockHeight(this.pageNotes);
      this.pageNotes = notesAfter;

      const endsParagraph = idx + take >= lines.length;
      const item: RenderPageItem = {
        type: 'text',
        lines: lines.slice(idx, idx + take),
        indentFirst: idx === 0 && startsWithIndent,
        endsParagraph,
        spaceAfter: endsParagraph ? PAGE_FRAME.paragraphGap : 0,
      };
      if (align) item.align = align;
      this.addBlock(item, take * lh + (endsParagraph ? PAGE_FRAME.paragraphGap : 0) + notesDelta);
      idx += take;
      if (idx < lines.length) this.flush();
    }
    // після епіграфа, підпису чи вірша абзац починається без відступу, як після заголовка
    if (align) this.afterHeading = true;
  }
}

/* ───────────────────────── розбір EPUB ───────────────────────── */

/** Блокові елементи, що містять текст. Раніше blockquote і li тут лише визнавались блоками, але самі не обходились,
 *  тож їхній текст (присвяти, епіграфи, списки) губився. */
const BLOCK_SELECTOR =
  'p, h1, h2, h3, h4, h5, h6, div, section, article, blockquote, li, dt, dd, pre, td, th, figcaption, caption, address, center';
/** Усе, що обходить розбір: блоки, розділювач сцен, картинки й якорі */
const NODE_SELECTOR = `${BLOCK_SELECTOR}, hr, img, image, svg, a[id], a[name]`;

/** textContent, але <br> перетворюється на '\n' (для заголовків із розривом рядка). */
function textWithBreaks(el: Element): string {
  let out = '';
  el.childNodes.forEach((c: ChildNode) => {
    if (c.nodeType === 3) out += c.textContent || '';
    else if (c.nodeType === 1) {
      const e = c as Element;
      out += /^BR$/i.test(e.tagName) ? '\n' : textWithBreaks(e);
    }
  });
  return out;
}

/** Текст заголовка-абзацу: <br> лишається розривом рядка, решта пробілів стискається. */
function headingWithBreaks(el: Element): string {
  return textWithBreaks(el)
    .split('\n')
    .map((part) => part.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join('\n');
}

/** Ім'я файлу картинки з її src / xlink:href / href (нижній регістр). */
function imageSrcBase(node: Element): string {
  const raw = node.getAttribute('src') || node.getAttribute('xlink:href') || node.getAttribute('href') || '';
  return raw.split('/').pop()?.split('?')[0]?.toLowerCase() || '';
}

/** Відступ від країв розвороту для картинки на два аркуші (3%), щоб вона не впиралась у край паперу. */
const FULL_PAGE_INSET = 0.03;

/** Показники документа для `isContentsDocument`: заголовки, частка посилань у тексті. */
function collectDocStats(body: Element, isNavDocument: boolean): DocStats {
  const headings = Array.from(body.querySelectorAll('h1, h2, h3, h4, h5, h6, p, div, span'))
    .map((e) => (e.textContent || '').replace(/\s+/g, ' ').trim())
    .filter((t) => t && t.length < 60)
    .slice(0, 4);
  const links = Array.from(body.querySelectorAll('a[href]'));
  const internal = links.filter((a) => isInternalHref(a.getAttribute('href')));
  return {
    headings,
    internalLinkCount: internal.length,
    linkTextLength: links.reduce((sum, a) => sum + (a.textContent || '').replace(/\s+/g, ' ').trim().length, 0),
    totalTextLength: (body.textContent || '').replace(/\s+/g, ' ').trim().length,
    isNavDocument,
  };
}

/** Текст, що лежить безпосередньо в контейнері (поза вкладеними блоками). */
function ownText(el: Element): string {
  let out = '';
  el.childNodes.forEach((c: ChildNode) => {
    if (c.nodeType === 3) {
      out += c.textContent || '';
    } else if (c.nodeType === 1) {
      const e = c as Element;
      if (/^(IMG|IMAGE|SVG)$/i.test(e.tagName)) return;
      if (e.matches?.(BLOCK_SELECTOR) || e.querySelector?.(BLOCK_SELECTOR)) return;
      out += e.textContent || '';
    }
  });
  return out.trim();
}

/**
 * Рядки, розділені <br>, — справді окремі рядки (вірш, адреса, вихідні дані), якщо їх кілька, кожен коротший за рядок
 * сторінки (понад ~100 знаків це вже абзац, який конвертер порізав на рядки) і разом їх небагато.
 */
export function isHardLineBlock(lines: string[]): boolean {
  if (lines.length < 2) return false;
  const lengths = lines.map((l) => stripStyles(l).length);
  return lengths.reduce((a, b) => a + b, 0) <= 700 && Math.max(...lengths) <= 100;
}

/**
 * Файл складається з самих приміток: після того як їхні тексти (`noteSkip`) прибрано, лишаються хіба заголовки
 * (на кшталт «Примітки»), а ні звичайного тексту, ні картинок немає.
 */
export function isNotesOnlyBody(body: Element, noteSkip: Set<Element>): boolean {
  let noteLeaves = 0;
  for (const n of Array.from(body.querySelectorAll(NODE_SELECTOR))) {
    if (noteSkip.has(n)) {
      if (isTextLeaf(n)) noteLeaves++;
      continue;
    }
    if (/^(IMG|IMAGE|SVG)$/i.test(n.tagName)) return false;
    if (isTextLeaf(n) && !/^H[1-6]$/i.test(n.tagName)) return false;
  }
  return noteLeaves > 0;
}

/** Файл — лише короткий заголовок без картинок («Примітки» на окремій сторінці). */
export function isHeadingOnlyBody(body: Element): boolean {
  if (body.querySelector('img, image, svg')) return false;
  const squash = (s: string | null) => (s || '').replace(/\s+/g, '');
  const total = squash(body.textContent).length;
  if (total === 0 || total > 60) return false;
  const inHeadings = Array.from(body.querySelectorAll('h1, h2, h3, h4, h5, h6')).reduce(
    (sum, h) => sum + squash(h.textContent).length,
    0
  );
  return inHeadings >= total;
}

/** Абзац без тексту й картинок — у джерелі так позначають розрив сцени чи відступ (конвертери лишають <p> </p>). */
function isEmptyParagraph(node: Element): boolean {
  if (node.tagName.toUpperCase() !== 'P') return false;
  return !(node.textContent || '').replace(/[\s\u00A0\u200B]+/g, '') && !node.querySelector('img, image, svg');
}

/** Блок із власним текстом (без вкладених блоків) — те, що ми друкуємо одним абзацом. */
function isTextLeaf(node: Element): boolean {
  const tag = node.tagName.toUpperCase();
  if (/^(IMG|IMAGE|SVG|HR)$/.test(tag)) return false;
  if (tag === 'A' && node.closest(BLOCK_SELECTOR)) return false;
  if (node.querySelector(BLOCK_SELECTOR)) return false;
  return !!(node.textContent || '').trim();
}

interface RunStyleInfo {
  style: number;
  bold: boolean;
  size: number;
}

/**
 * Текст абзацу фрагментами зі стилем (курсив/жирний із тегів і з таблиці стилів книги) та підсумок для вибору заголовків:
 * чи весь текст жирний і наскільки він більший за основний.
 */
function collectChunks(
  root: Element,
  sheet: StyleSheetIndex,
  cache: WeakMap<Element, RunStyleInfo>,
  noteRefs?: Map<Element, NoteEntry>
): { chunks: StyledChunk[]; allBold: boolean; maxSize: number; notes: NoteEntry[] } {
  const chunks: StyledChunk[] = [];
  /** Примітки, на які посилається цей блок, у порядку появи посилань (`note` у фрагменті — індекс сюди) */
  const notes: NoteEntry[] = [];
  let allBold = true;
  let anyText = false;
  let maxSize = 0;
  const infoOf = (el: Element): RunStyleInfo => {
    let v = cache.get(el);
    if (!v) {
      const r = resolveStyle(el, sheet);
      v = { style: (r.italic ? STYLE_ITALIC : 0) | (r.bold ? STYLE_BOLD : 0), bold: r.bold, size: r.size };
      cache.set(el, v);
    }
    return v;
  };
  const walk = (n: Node) => {
    if (n.nodeType === 3) {
      const t = n.textContent || '';
      if (!t) return;
      const info = infoOf((n.parentNode as Element) || root);
      chunks.push({ text: t, style: info.style });
      if (t.trim()) {
        anyText = true;
        if (!info.bold) allBold = false;
        if (info.size > maxSize) maxSize = info.size;
      }
    } else if (n.nodeType === 1) {
      const e = n as Element;
      const tag = e.tagName.toUpperCase();
      if (/^(IMG|IMAGE|SVG|SCRIPT|STYLE)$/.test(tag)) return;
      if (tag === 'BR') {
        chunks.push({ text: ' ', style: 0, br: true });
        return;
      }
      // посилання на примітку стає маркером (піднесений номер), а сама примітка йде внизу сторінки
      const entry = tag === 'A' ? noteRefs?.get(e) : undefined;
      if (entry) {
        chunks.push({ text: entry.label, style: 0, note: notes.length });
        notes.push(entry);
        return;
      }
      e.childNodes.forEach(walk);
    }
  };
  root.childNodes.forEach(walk);
  return { chunks, allBold: anyText && allBold, maxSize, notes };
}

/** Прибирає перші n символів тексту з фрагментів (підпис примітки на початку її абзацу) */
function dropLeadingChars(chunks: StyledChunk[], n: number): StyledChunk[] {
  const out: StyledChunk[] = [];
  let left = n;
  for (const c of chunks) {
    if (left <= 0) out.push(c);
    else if (c.text.length <= left) left -= c.text.length;
    else {
      out.push({ ...c, text: c.text.slice(left) });
      left = 0;
    }
  }
  return out;
}

/**
 * Межі вмісту картинки (частки 0…1) на однорідному полотні; null, якщо полотно строкате чи картинка порожня.
 * Дивиться на зменшену копію (до 600 px), тож вартість не залежить від розміру картинки.
 */
function probeContentBounds(img: HTMLImageElement): InkBounds | null {
  const natW = img.naturalWidth;
  const natH = img.naturalHeight;
  if (natW < 64 || natH < 64) return null;
  try {
    const k = Math.min(1, 600 / Math.max(natW, natH));
    const cw = Math.max(8, Math.round(natW * k));
    const ch = Math.max(8, Math.round(natH * k));
    const probe = document.createElement('canvas');
    probe.width = cw;
    probe.height = ch;
    const pctx = probe.getContext('2d', { willReadFrequently: true }) as CanvasRenderingContext2D | null;
    if (!pctx) return null;
    pctx.imageSmoothingEnabled = true;
    pctx.imageSmoothingQuality = 'high';
    pctx.drawImage(img, 0, 0, cw, ch);
    return contentBounds(pctx.getImageData(0, 0, cw, ch).data, cw, ch);
  } catch {
    return null;
  }
}

/**
 * Якщо на великому білому полотні лише невеликий орнамент (меч на шмуцтитулі, віньєтка), повертає картинку, обрізану
 * по орнаменту (з полями). Інакше null.
 */
function cropOrnament(img: HTMLImageElement): { dataUrl: string; w: number; h: number } | null {
  const natW = img.naturalWidth;
  const natH = img.naturalHeight;
  if (natW < 500 || natH < 300) return null;
  try {
    const k = Math.min(1, 200 / Math.max(natW, natH));
    const cw = Math.max(1, Math.round(natW * k));
    const ch = Math.max(1, Math.round(natH * k));
    const probe = document.createElement('canvas');
    probe.width = cw;
    probe.height = ch;
    const pctx = probe.getContext('2d', { willReadFrequently: true }) as CanvasRenderingContext2D | null;
    if (!pctx) return null;
    pctx.fillStyle = '#fff';
    pctx.fillRect(0, 0, cw, ch);
    pctx.drawImage(img, 0, 0, cw, ch);
    const bounds = inkBounds(pctx.getImageData(0, 0, cw, ch).data, cw, ch);
    if (!bounds || !isOrnamentBounds(bounds, natW, natH)) return null;

    const padX = Math.max(8, (bounds.x1 - bounds.x0) * natW * 0.08);
    const padY = Math.max(8, (bounds.y1 - bounds.y0) * natH * 0.08);
    const sx = Math.max(0, Math.floor(bounds.x0 * natW - padX));
    const sy = Math.max(0, Math.floor(bounds.y0 * natH - padY));
    const sw = Math.min(natW - sx, Math.ceil((bounds.x1 - bounds.x0) * natW + 2 * padX));
    const sh = Math.min(natH - sy, Math.ceil((bounds.y1 - bounds.y0) * natH + 2 * padY));
    if (sw < 4 || sh < 4) return null;
    const out = document.createElement('canvas');
    out.width = sw;
    out.height = sh;
    const octx = out.getContext('2d');
    if (!octx) return null;
    octx.fillStyle = '#fff';
    octx.fillRect(0, 0, sw, sh);
    octx.drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh);
    return { dataUrl: out.toDataURL('image/png'), w: sw, h: sh };
  } catch {
    return null;
  }
}

export async function parseFullEpub(
  fileData: any,
  onProgress?: (percent: number) => void
): Promise<{ pages: RenderBookPage[]; toc: TocItem[]; pageCount: number }> {
  await loadBookFonts();

  const epub = ePub(fileData);
  await epub.ready;

  const nav = await (epub.loaded as any).navigation;
  const rawToc = nav?.toc || [];
  const spine = (epub.spine as any).spineItems || [];
  /** Мова книжки з метаданих (dc:language): за нею вирішуємо, чи перекладати службові заголовки */
  const bookLanguage = String((epub as any).packaging?.metadata?.language || '');

  const parsedToc: TocItem[] = [];
  const flatten = (items: any[]) => {
    for (const item of items) {
      const rawHref = item.href || '';
      const cleanHref = rawHref.split('#')[0].split('/').pop()?.toLowerCase() || '';

      const matchingSpineIdx = spine.findIndex((s: any) => {
        const sHref = (s.href || s.url || s.canonical || '').split('/').pop()?.toLowerCase() || '';
        return sHref && cleanHref && (sHref.includes(cleanHref) || cleanHref.includes(sHref));
      });

      const label = localizeStandardHeading((item.label || item.title || '').trim(), bookLanguage) || 'Розділ';
      const children = item.subitems || item.children;
      const hasChildren = Boolean(children && Array.isArray(children) && children.length > 0);
      const isDivider = isTocDivider(label, hasChildren);

      parsedToc.push({
        id: item.id || item.href || String(Math.random()),
        label,
        href: rawHref,
        spineIndex: matchingSpineIdx >= 0 ? matchingSpineIdx : parsedToc.length,
        isDivider,
      });

      if (hasChildren) {
        flatten(children);
      }
    }
  };

  if (rawToc && Array.isArray(rawToc) && rawToc.length > 0) {
    flatten(rawToc);
  } else {
    spine.forEach((s: any, idx: number) => {
      parsedToc.push({
        id: `spine_${idx}`,
        label: `Розділ ${idx + 1}`,
        href: s.href || '',
        spineIndex: idx,
        isDivider: false,
      });
    });
  }

  const zipFiles = (epub as any).archive?.zip?.files || {};
  const zipKeys = Object.keys(zipFiles);
  const measureCanvas = document.createElement('canvas');
  const mCtx = measureCanvas.getContext('2d')!;
  const builder = new PageBuilder((font, s) => {
    mCtx.font = font;
    return cachedWidth(mCtx, s);
  });

  const spineStartPages = new Map<number, number>();
  const anchorPages = new Map<string, number>();

  let hasSkippedCoverImage = false;
  /** Основний текст книги ще не починався: окремі сторінки вступу (титул, присвята) лягають на окремий аркуш справа */
  let frontMatter = true;
  const totalSpine = spine.length;
  /** Файли spine, які є власним змістом EPUB і в книгу не потрапляють */
  const removedSpine = new Set<number>();
  /** Картинки-титули всередині заголовків: їх виводимо як окремі аркуші (див. pushRectoPage) */
  const titlePics = new Set<Element>();

  /** Параметри розкладки картинки такого розміру на аркуші цієї книги */
  const planInputFor = (natW: number, natH: number): ImagePlanInput => ({
    natW,
    natH,
    sheetW: PAGE_FRAME.canvasWidth,
    sheetH: PAGE_FRAME.canvasHeight,
    textW: PAGE_FRAME.width,
    frameW: PAGE_FRAME.width,
    frameH: PAGE_FRAME.height,
    inset: FULL_PAGE_INSET,
  });
  /** Як показати картинку такого розміру (на сторінку, на розворот чи в тексті) */
  const planFor = (natW: number, natH: number) => planEpubImage(planInputFor(natW, natH));

  /** Розмір картинки з її файлу в архіві (без декодування) */
  const readImageSize = async (node: Element): Promise<{ w: number; h: number } | null> => {
    const name = imageSrcBase(node);
    const key = name ? zipKeys.find((k) => k.toLowerCase().endsWith(name)) : undefined;
    if (!key || !zipFiles[key]) return null;
    try {
      return imageSize(await zipFiles[key].async('uint8array'));
    } catch {
      return null;
    }
  };

  /** Ім'я файлу обкладинки з OPF (нижній регістр); порожньо, якщо OPF її не вказує */
  const coverBase = ((epub as any).packaging?.coverPath || '').toString().split('/').pop()?.split('?')[0]?.toLowerCase() || '';

  /** Байти файлу з архіву за ім'ям (нижній регістр) */
  const readZipBytes = async (name: string): Promise<Uint8Array | null> => {
    const key = name ? zipKeys.find((k) => k.toLowerCase().endsWith(name)) : undefined;
    if (!key || !zipFiles[key]) return null;
    try {
      return await zipFiles[key].async('uint8array');
    } catch {
      return null;
    }
  };
  /**
   * Calibre кладе обкладинку двічі: у службовий titlepage і окремим файлом книги, часто під іншою назвою (00007.jpg
   * замість calibre_cover.jpg). Картинка з тим самим вмістом, що й обкладинка з OPF, — теж обкладинка.
   */
  let coverFingerprint: string | null | undefined;
  const sameImageAsCover = async (node: Element): Promise<boolean> => {
    if (!coverBase) return false;
    if (coverFingerprint === undefined) {
      const bytes = await readZipBytes(coverBase);
      coverFingerprint = bytes ? bytesFingerprint(bytes) : null;
    }
    if (!coverFingerprint) return false;
    const bytes = await readZipBytes(imageSrcBase(node));
    return !!bytes && bytesFingerprint(bytes) === coverFingerprint;
  };

  /** Записи змісту за файлами spine: за ними знаходимо заголовки розділів, набрані звичайними абзацами */
  const tocLabelsBySpine = new Map<number, TocLabelInfo[]>();
  for (const entry of parsedToc) {
    const key = headingKey(entry.label);
    if (!key) continue;
    const anchor = entry.href.includes('#') ? entry.href.split('#')[1] : undefined;
    const list = tocLabelsBySpine.get(entry.spineIndex) || [];
    list.push({ key, level: entry.isDivider ? 1 : 2, anchor });
    tocLabelsBySpine.set(entry.spineIndex, list);
  }

  /** Записи навігації книги (NCX / nav): за ними впізнаємо власний зміст, хоч би як його зверстало видавництво */
  const tocNav = buildTocNavIndex(rawToc && Array.isArray(rawToc) && rawToc.length > 0 ? parsedToc : []);
  const ownTocBlocks = (body: Element, href: string): Element[] =>
    findTocLikeBlocks(body, tocNav, href.split('/').pop()?.split('?')[0]?.toLowerCase() || '');

  /** Таблиці стилів книги (один і той самий набір файлів розбираємо лише раз) */
  const cssCache = new Map<string, StyleSheetIndex>();
  const runStyleCache = new WeakMap<Element, RunStyleInfo>();
  const loadDocStyles = async (document_: any): Promise<StyleSheetIndex> => {
    try {
      const links = Array.from(document_.querySelectorAll('link[rel~="stylesheet"], link[type="text/css"]')) as Element[];
      const hrefs = links.map((l) => l.getAttribute('href') || '').filter(Boolean);
      const inline = (Array.from(document_.querySelectorAll('style')) as Element[]).map((st) => st.textContent || '').join('\n');
      const key = `${hrefs.join('|')}#${inline.length}:${inline.slice(0, 48)}`;
      const cached = cssCache.get(key);
      if (cached) return cached;
      const sheet = emptyStyleSheet();
      for (const href of hrefs) {
        const base = href.split('#')[0].split('?')[0].split('/').pop()?.toLowerCase() || '';
        const zkey = base ? zipKeys.find((k) => k.toLowerCase().endsWith(base)) : undefined;
        if (zkey && zipFiles[zkey]) {
          try {
            parseStyleSheet(await zipFiles[zkey].async('string'), sheet);
          } catch {
            /* пошкоджений CSS не критичний */
          }
        }
      }
      if (inline) parseStyleSheet(inline, sheet);
      cssCache.set(key, sheet);
      return sheet;
    } catch {
      return emptyStyleSheet();
    }
  };

  // Примітки. Посилання на них лежать в одних файлах, самі примітки — часто в інших (окремі файли чи розділ у кінці
  // книги), тож усі файли завантажуємо наперед і зв'язуємо посилання з примітками до розбору тексту.
  const noteSources: NoteSource[] = [];
  const spineBodies: (Element | null)[] = [];
  for (let i = 0; i < totalSpine; i++) {
    spineBodies.push(null);
    try {
      await spine[i].load(epub.load.bind(epub));
      const noteDoc = spine[i].document || spine[i].contents;
      const noteBody: Element | null = noteDoc ? noteDoc.querySelector('body') || noteDoc.documentElement || noteDoc : null;
      if (noteBody) {
        spineBodies[i] = noteBody;
        const navProps = spine[i].properties;
        const isOwnContents = isContentsDocument(collectDocStats(noteBody, Array.isArray(navProps) && navProps.includes('nav')));
        noteSources.push({
          key: fileKeyOf(spine[i].href || spine[i].url || spine[i].canonical || ''),
          body: noteBody,
          // у власному змісті книги посилання — це не примітки
          ignore: isOwnContents
            ? [noteBody]
            : [...findNavigationBlocks(noteBody), ...ownTocBlocks(noteBody, spine[i].href || spine[i].url || spine[i].canonical || '')],
        });
      }
    } catch {
      /* файл із помилкою розбере основний цикл */
    }
    onProgress?.(Math.round(((i + 1) / totalSpine) * 15));
  }
  const noteDetection = detectNotes(noteSources);
  const noteSkip = noteDetection.skip;
  /** Після файлу i (поминаючи порожні файли й самотні заголовки) йдуть самі примітки */
  const notesFollow = (i: number): boolean => {
    for (let j = i + 1; j < totalSpine; j++) {
      const next = spineBodies[j];
      if (!next || !(next.textContent || '').trim()) continue;
      if (isNotesOnlyBody(next, noteSkip)) return true;
      if (!isHeadingOnlyBody(next)) return false;
    }
    return false;
  };

  /** Примітка для верстальника: підпис і текст зі стилями (курсив з її власного файлу); один раз на примітку */
  const noteInputCache = new Map<NoteEntry, NoteInput>();
  const noteInputOf = async (entry: NoteEntry): Promise<NoteInput> => {
    const cached = noteInputCache.get(entry);
    if (cached) return cached;
    const parts: string[] = [];
    for (let b = 0; b < entry.blocks.length; b++) {
      const block = entry.blocks[b];
      const blockSheet = await loadDocStyles(block.ownerDocument);
      let { chunks } = collectChunks(block, blockSheet, runStyleCache);
      if (b === 0 && entry.stripLabel) {
        // підпис на початку абзацу («3 Баньйо — тюрма») зрізаємо: його друкує сам верстальник
        chunks = dropLeadingChars(chunks, labelPrefixLength(chunks.map((c) => c.text).join(''), entry.label));
      }
      for (const group of splitAtBreaks(chunks)) for (const line of group) parts.push(chunksToRichText(line));
    }
    const input: NoteInput = { label: entry.label, text: parts.join(' ').replace(/\s+/g, ' ').trim() };
    noteInputCache.set(entry, input);
    return input;
  };

  for (let i = 0; i < totalSpine; i++) {
    const item = spine[i];
    const sHref = (item.href || item.url || item.canonical || '').split('/').pop()?.toLowerCase() || '';
    const isCoverSpine = i === 0 || sHref.includes('cover') || (item.idref && String(item.idref).toLowerCase().includes('cover'));

    // кожен файл spine починається з нової сторінки
    builder.startSpine();
    spineStartPages.set(i, builder.pages.length);

    try {
      await item.load(epub.load.bind(epub));
      const doc = item.document || item.contents;
      if (!doc) continue;

      const body = doc.querySelector('body') || doc.documentElement || doc;
      const textContent = body.textContent || '';
      const bodyTextLen = textContent.trim().length;
      const hasLotsOfText = bodyTextLen > 150;
      const sheet = await loadDocStyles(doc);

      // Власний зміст EPUB прибираємо: у застосунку є свій (у книзі він залишився б зайвими сторінками)
      const isNavDoc = Array.isArray(item.properties) && item.properties.includes('nav');
      const isContents = isContentsDocument(collectDocStats(body, isNavDoc));
      if (isContents) removedSpine.add(i);

      // Обкладинка — на корінці й обкладинці книги на полиці, у самій книзі її немає. Calibre загортає її
      // у <svg><image>, тож шукаємо файл без тексту з однією картинкою: або це картинка-обкладинка з OPF,
      // або (якщо OPF її не вказує) перший такий файл.
      const imageNodes = Array.from(body.querySelectorAll('img, image')) as Element[];
      const isCoverDoc =
        !isContents &&
        isCoverDocument({
          textless: !hasLotsOfText,
          imageCount: imageNodes.length,
          matchesOpfCover:
            imageNodes.length === 1 &&
            !hasLotsOfText &&
            ((!!coverBase && imageSrcBase(imageNodes[0]) === coverBase) || (await sameImageAsCover(imageNodes[0]))),
          hasOpfCover: !!coverBase,
          coverAlreadyFound: hasSkippedCoverImage,
          isCoverSpine: !!isCoverSpine,
        });
      if (isCoverDoc) {
        hasSkippedCoverImage = true;
        removedSpine.add(i); // запис «Обкладинка» у змісті теж не потрібен
      }

      const nodes = isContents || isCoverDoc ? [] : Array.from(body.querySelectorAll(NODE_SELECTOR));

      // Власний зміст усередині файлу (список «Розділ 1…Епілог» після анотації, таблиця Gutenberg, зміст без посилань) —
      // навігація, а не текст книги. Його блоки пропускаємо, але якорі в них реєструємо: на них можуть вести посилання.
      const navSkip = new Set<Element>();
      if (nodes.length > 0) {
        for (const block of [...findNavigationBlocks(body), ...ownTocBlocks(body, sHref)]) {
          navSkip.add(block);
          block.querySelectorAll('*').forEach((e: Element) => navSkip.add(e));
        }
      }

      // Попередній огляд файлу: які блоки — заголовки розділів за змістом, скільки в ньому порожніх абзаців-розділювачів
      const leafNodes: Element[] = [];
      const leafInfos: TextBlockInfo[] = [];
      let emptyParagraphs = 0;
      for (const n of nodes as Element[]) {
        if (navSkip.has(n)) continue;
        // тексти приміток стоять внизу сторінок, а не в потоці
        if (noteSkip.has(n)) continue;
        if (isTextLeaf(n)) {
          leafNodes.push(n);
          leafInfos.push({
            text: localizeStandardHeading((n.textContent || '').replace(/\s+/g, ' ').trim(), bookLanguage),
            id: n.getAttribute('id') || n.getAttribute('name'),
          });
        } else if (isEmptyParagraph(n)) {
          emptyParagraphs++;
        }
      }
      const leafIndex = new Map<Element, number>(leafNodes.map((n, idx) => [n, idx]));
      const headingMatches = findTocHeadings(leafInfos, tocLabelsBySpine.get(i) || []);

      // Файл із самих приміток (і, може, заголовка «Примітки») чи самотній заголовок «Примітки» перед такими файлами:
      // усе це тепер стоїть внизу сторінок, тож файл, як і запис про нього у змісті, зникає з книги
      const notesOnly =
        !isContents &&
        !isCoverDoc &&
        (isNotesOnlyBody(body, noteSkip) || (isHeadingOnlyBody(body) && notesFollow(i)));
      if (notesOnly) removedSpine.add(i);

      // Окрема сторінка вступу (титул, піваркуш, присвята, епіграф): як у друкованій книзі, вона лягає справа на окремий
      // аркуш зі чистим зворотом, а не на зворот попередньої сторінки (наприклад, другий титул за першим).
      const fileHasHeading = leafNodes.some((n) => /^H[1-6]$/i.test(n.tagName)) || headingMatches.size > 0;
      const standalone = isStandaloneFrontPage({
        frontMatter,
        textLength: bodyTextLen,
        imageCount: imageNodes.length,
        hasHeading: fileHasHeading,
        isContents: isContents || notesOnly,
        isCover: isCoverDoc,
      });
      let rectoAligned = false;
      /** Перед першим текстом чи малою картинкою такого файлу: наступна сторінка має бути правою */
      const ensureRecto = () => {
        if (!standalone || rectoAligned) return;
        rectoAligned = true;
        builder.startOnRecto();
        spineStartPages.set(i, builder.pages.length);
      };

      // Порожніх абзаців забагато (ними розставлено відступи між усіма абзацами) — це не розриви сцен
      const gapsEnabled = emptyParagraphs <= 0.3 * Math.max(1, leafNodes.length);
      let sawContent = false;
      let pendingGap = false;
      let leadingEmpties = 0;
      const consumed = new Set<Element>();

      for (const node of nodes as HTMLElement[]) {
        const tag = node.tagName.toUpperCase();

        const nodeId = node.id || node.getAttribute('name');
        if (nodeId && sHref) {
          const key = `${sHref}#${nodeId}`;
          const pageIdx = builder.pages.length; // сторінка, яка зараз наповнюється
          if (!anchorPages.has(key)) {
            anchorPages.set(key, pageIdx);
          }
          if (!anchorPages.has(nodeId)) {
            anchorPages.set(nodeId, pageIdx);
          }
        }

        if (navSkip.has(node) || noteSkip.has(node) || notesOnly) continue;

        if (tag === 'IMG' || tag === 'IMAGE') {
          const rawSrc = node.getAttribute('src') || node.getAttribute('xlink:href') || node.getAttribute('href');
          if (rawSrc) {
            // Скіпаємо лише першу титульну обкладинку (cover) книги
            if (!hasSkippedCoverImage && (isCoverSpine || !hasLotsOfText)) {
              hasSkippedCoverImage = true;
              continue;
            }

            let imgDataUrl: string | null = null;
            try {
              const cleanName = rawSrc.split('/').pop()?.split('?')[0]?.toLowerCase() || '';
              const matchingKey = zipKeys.find((k) => k.toLowerCase().endsWith(cleanName));
              if (matchingKey && zipFiles[matchingKey]) {
                const base64 = await zipFiles[matchingKey].async('base64');
                const ext = cleanName.endsWith('.png') ? 'png' : cleanName.endsWith('.svg') ? 'svg+xml' : 'jpeg';
                imgDataUrl = `data:image/${ext};base64,${base64}`;
              }
            } catch (e) {
              console.warn('Помилка завантаження зображення:', e);
            }

            if (imgDataUrl) {
              let img = lruGet(globalImageCache, imgDataUrl);
              if (!img) {
                img = new Image();
                img.src = imgDataUrl;
                await new Promise((res) => {
                  img!.onload = () => res(true);
                  img!.onerror = () => res(false);
                });
                lruSet(globalImageCache, imgDataUrl, img, MAX_CACHED_IMAGES);
              }

              const natW = img.naturalWidth || 400;
              const natH = img.naturalHeight || 300;

              // Велике біле полотно з маленьким орнаментом (меч на шмуцтитулі): обрізаємо по орнаменту й ставимо
              // невеликим, а не розтягуємо на сторінку чи на розворот.
              const ornament = cropOrnament(img);
              if (ornament) {
                const k = Math.min(PAGE_FRAME.width / natW, 1.5);
                const ow = Math.max(1, Math.round(ornament.w * k));
                const oh = Math.max(1, Math.round(ornament.h * k));
                if (!hasLotsOfText) {
                  const orn: RenderPageItem = { type: 'image', dataUrl: ornament.dataUrl, w: ow, h: oh, isFullPage: true };
                  if (standalone || titlePics.has(node)) builder.pushRectoPage(orn);
                  else builder.pushWholePage(orn);
                } else {
                  ensureRecto();
                  if (!builder.fitsOnPage(oh) && builder.items.length > 0) builder.flush();
                  builder.addBlock({ type: 'image', dataUrl: ornament.dataUrl, w: ow, h: oh, isFullPage: false }, oh + 14);
                }
                sawContent = true;
                continue;
              }

              // На всю сторінку — лише якщо роздільності вистачає; дрібні й тонкі картинки лишаються
              // в природному розмірі й ідуть у тексті одразу після попереднього абзацу.
              let plan = planFor(natW, natH);
              // Картинка на сторінку, намальована на великому полотні з порожніми полями (титул на альбомному аркуші з написом
              // посередині), після вписування полотна виходить дрібною, а сторінка — порожньою. Поля обрізаємо, і вміст
              // займає сторінку, як у друкованій книзі.
              let crop: PixelRect | undefined;
              if (plan.mode !== 'inline') {
                const trimmed = planTrimmedImage(planInputFor(natW, natH), probeContentBounds(img));
                if (trimmed) {
                  plan = trimmed.plan;
                  crop = trimmed.crop;
                }
              }
              const cropField = crop ? { crop } : {};
              sawContent = true;

              if (plan.mode === 'spread') {
                builder.pushSpread({
                  type: 'image',
                  dataUrl: imgDataUrl,
                  w: plan.w,
                  h: plan.h,
                  isFullPage: true,
                  fullBleed: true,
                  ...cropField,
                });
              } else if (plan.mode === 'full') {
                // у рамці тексту: ті самі поля, що й у сторінок з текстом
                const page: RenderPageItem = { type: 'image', dataUrl: imgDataUrl, w: plan.w, h: plan.h, isFullPage: true, ...cropField };
                // титульні сторінки (картинки в заголовку) — як у друку: аркуш із чистим зворотом
                if (standalone || titlePics.has(node)) builder.pushRectoPage(page);
                else if (!builder.addPlateUnderHeading(page)) builder.pushWholePage(page);
              } else {
                ensureRecto();
                if (!builder.fitsOnPage(plan.h) && builder.items.length > 0) builder.flush();
                builder.addBlock(
                  { type: 'image', dataUrl: imgDataUrl, w: plan.w, h: plan.h, isFullPage: false },
                  plan.h + 14
                );
              }
            }
          }
        } else if (tag === 'SVG') {
          // <svg><image/></svg> — це обгортка над картинкою: саму картинку обробляє вузол IMAGE нижче.
          // Інакше вийшло б дві сторінки: порожня (data-URL SVG не бачить зовнішнього файлу) і справжня.
          if (node.querySelector('image, img')) continue;
          if (!hasSkippedCoverImage && isCoverSpine) {
            hasSkippedCoverImage = true;
            continue;
          }

          const svgHtml = node.outerHTML;
          const svgDataUrl = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svgHtml);
          let img = lruGet(globalImageCache, svgDataUrl);
          if (!img) {
            img = new Image();
            img.src = svgDataUrl;
            await new Promise((res) => {
              img!.onload = () => res(true);
              img!.onerror = () => res(false);
            });
            lruSet(globalImageCache, svgDataUrl, img, MAX_CACHED_IMAGES);
          }

          const natW = img.naturalWidth || 300;
          const natH = img.naturalHeight || 120;
          // векторна графіка не розмивається, тож заповнює рамку тексту
          const svgScale = Math.min(PAGE_FRAME.width / natW, PAGE_FRAME.height / natH);
          builder.pushWholePage({
            type: 'image',
            dataUrl: svgDataUrl,
            w: Math.round(natW * svgScale),
            h: Math.round(natH * svgScale),
            isFullPage: true,
          });
        } else if (tag === 'HR') {
          // горизонтальна лінія між сценами — як і порожній абзац, порожній рядок
          if (sawContent) pendingGap = true;
        } else {
          // Контейнер із вкладеними блоками: беремо лише його власний текст,
          // а вкладені <p>/<div> опрацюються окремо (раніше текст дублювався: спершу цілим контейнером, потім по абзацах).
          if (node.querySelector(BLOCK_SELECTOR)) {
            const own = ownText(node);
            if (own) {
              builder.addText(own, 'P');
              sawContent = true;
            }
            continue;
          }
          // Посилання всередині абзацу вже входить до його тексту
          if (tag === 'A' && node.closest(BLOCK_SELECTOR)) continue;
          if (consumed.has(node)) continue;
          const isHeadingTag = /^H[1-6]$/.test(tag);

          // Заголовок, усередині якого картинки-сторінки (титульні сторінки), — це не текст: сторінками є самі
          // картинки, а назва в заголовку лише дублює їх. Тож текст не друкуємо (як у друкованому виданні),
          // а пара титулів (англійський і український) стає розворотом.
          if (isHeadingTag) {
            const pics = Array.from(node.querySelectorAll('img, image')) as Element[];
            if (pics.length > 0) {
              let pagePics = 0;
              for (const pic of pics) {
                const size = await readImageSize(pic);
                if (size && planFor(size.w, size.h).mode !== 'inline') pagePics++;
              }
              if (pagePics > 0) {
                // самі картинки виведе гілка IMG нижче, кожну окремим аркушем (лицьовий бік + чистий зворот)
                for (const pic of pics) titlePics.add(pic);
                continue;
              }
            }
          }

          if (isHeadingTag) {
            const rawHeading = textWithBreaks(node).trim();
            const headingText = rawHeading ? localizeStandardHeading(rawHeading, bookLanguage) : rawHeading;
            if (!headingText) continue;
            // короткий заголовок наприкінці файлу, далі за яким у книзі йдуть самі примітки («Примітки» після анотації):
            // примітки тепер внизу сторінок, а заголовок лишився б на сторінці самотнім
            if (leafIndex.get(node) === leafNodes.length - 1 && headingText.length <= 40 && notesFollow(i)) continue;
            pendingGap = false;
            builder.addText(headingText, tag);
            sawContent = true;
            continue;
          }

          const plain = (node.textContent || '').trim();
          if (!plain) {
            // порожній абзац: на початку файлу — лише відступ, далі — розрив сцени
            if (isEmptyParagraph(node)) {
              if (sawContent) pendingGap = true;
              else leadingEmpties++;
            }
            continue;
          }

          // Заголовок розділу, набраний звичайним абзацом: його назва збігається із записом змісту
          const leafIdx = leafIndex.get(node);
          const match = leafIdx !== undefined ? headingMatches.get(leafIdx) : undefined;
          const { chunks, allBold, maxSize, notes } = collectChunks(node, sheet, runStyleCache, noteDetection.refs);
          const looksLikeStyledHeading =
            headingMatches.size === 0 && leafIdx !== undefined && leafIdx <= 1 && allBold && maxSize >= 1.15 && plain.length <= 90;
          if (match || looksLikeStyledHeading) {
            let headingText = localizeStandardHeading(headingWithBreaks(node), bookLanguage);
            if (match && match.span === 2 && leafIdx !== undefined) {
              const next = leafNodes[leafIdx + 1];
              if (next) {
                consumed.add(next);
                headingText += '\n' + localizeStandardHeading((next.textContent || '').replace(/\s+/g, ' ').trim(), bookLanguage);
              }
            }
            pendingGap = false;
            builder.addText(headingText, match && match.level === 1 ? 'H1' : 'H2');
            sawContent = true;
            continue;
          }

          // Звичайний абзац: вирівнювання й курсив/жирний із таблиці стилів
          const style = resolveStyle(node, sheet);
          const align = (style.align === 'center' || style.align === 'right') && plain.length <= 300 ? style.align : undefined;
          ensureRecto();
          if (!sawContent && leadingEmpties >= 3 && bodyTextLen < 700) {
            // присвята чи епіграф: автор опускає текст порожніми абзацами
            builder.addTopSpace(Math.min(leadingEmpties, 14));
          }
          if (pendingGap && gapsEnabled) builder.addGap();
          pendingGap = false;
          // <br> усередині абзацу: короткі рядки (вірш, адреса, вихідні дані) лишаються окремими рядками,
          // два <br> підряд починають новий абзац, а в решті випадків <br> просто розділяє слова
          // примітки абзацу: у порядку маркерів у тексті (кожна частина між <br> бере ті, чиї маркери в ній)
          const noteInputs = notes.length > 0 ? await Promise.all(notes.map(noteInputOf)) : [];
          for (const group of splitAtBreaks(chunks)) {
            const lineTexts = group.map((lineChunks) => chunksToRichText(lineChunks));
            const groupNotes = noteInputs.length
              ? group.flatMap((line) => line.filter((c) => c.note !== undefined).map((c) => noteInputs[c.note as number]))
              : undefined;
            if (isHardLineBlock(lineTexts)) {
              builder.addLines(lineTexts, style.align === 'center' || style.align === 'right' ? style.align : 'left', groupNotes);
            } else {
              builder.addText(lineTexts.join(' '), tag, { align, notes: groupNotes });
            }
          }
          sawContent = true;
        }
      }

      builder.flush();
      // Аркуш закінчено: зворот титулу чи присвяти лишається чистим
      if (standalone) builder.endLeaf();
      // Вступ закінчується з першим розділом чи першим довгим файлом
      if (!isContents && !notesOnly && !isCoverDoc && endsFrontMatter(bodyTextLen, fileHasHeading)) frontMatter = false;
    } catch (e) {
      console.warn('Error loading spine item:', e);
      builder.flush();
    }

    onProgress?.(15 + Math.round(((i + 1) / totalSpine) * 85));
  }

  builder.flush();
  const allPages = builder.pages;

  if (allPages.length % 2 !== 0) {
    allPages.push({ items: [], head: '', v: LAYOUT_VERSION });
  }

  // Записи, що вели на прибраний власний зміст EPUB, зникають; запис «Зміст» / «Contents» теж — це й є наш зміст
  const tocEntries = parsedToc.filter((item) => !removedSpine.has(item.spineIndex) && !isContentsHeading(item.label));

  const resolvedToc = tocEntries.map((item) => {
    const rawHref = item.href || '';
    const cleanFile = rawHref.split('#')[0].split('/').pop()?.toLowerCase() || '';
    const anchor = rawHref.includes('#') ? rawHref.split('#')[1] : null;

    let targetPage = spineStartPages.get(item.spineIndex);

    if (anchor) {
      const key1 = `${cleanFile}#${anchor}`;
      if (anchorPages.has(key1)) {
        targetPage = anchorPages.get(key1);
      } else if (anchorPages.has(anchor)) {
        targetPage = anchorPages.get(anchor);
      }
    }

    return {
      ...item,
      pageNumber: targetPage != null ? targetPage + 1 : undefined,
    };
  });

  return {
    pages: allPages,
    // «Розділ 1» + «Народження в могилі» на одній сторінці — це один розділ, а не два записи
    toc: mergeSamePageToc(resolvedToc),
    pageCount: allPages.length,
  };
}

/* ───────────────────────── хук ───────────────────────── */

export function useBookPages(
  bookRecord: BookRecord | null,
  active: boolean,
  onPageChange?: (current: number, total: number) => void
) {
  const [pages, setPages] = useState<RenderBookPage[]>(bookRecord?.parsedPages || []);
  const [currentPage, setCurrentPage] = useState(0);
  const [toc, setToc] = useState<TocItem[]>(bookRecord?.toc || []);

  const saveTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onPageChangeRef = useRef(onPageChange);
  onPageChangeRef.current = onPageChange;

  const totalEstimatedPages = useMemo(() => {
    return Math.max(bookRecord?.pageCount || 0, pages.length);
  }, [bookRecord?.pageCount, pages.length]);

  /** true, якщо книгу розібрано старою розміткою — її треба додати на полицю наново */
  const needsReparse = useMemo(() => pages.length > 0 && pages[0]?.v !== LAYOUT_VERSION, [pages]);

  const debouncedSaveProgress = useCallback(
    (pageIdx: number, total: number) => {
      if (saveTimeoutRef.current) clearTimeout(saveTimeoutRef.current);
      saveTimeoutRef.current = setTimeout(async () => {
        if (!bookRecord?.id || total <= 0) return;
        const pct = Math.min(100, Math.max(0, Math.round(((pageIdx + 1) / total) * 100)));
        try {
          await db.books.update(bookRecord.id, { progress: pct, lastRead: new Date() });
        } catch (e) {
          console.warn('Помилка збереження прогресу:', e);
        }
      }, 400);
    },
    [bookRecord]
  );

  useEffect(() => {
    onPageChangeRef.current?.(currentPage, totalEstimatedPages);
  }, [currentPage, totalEstimatedPages]);

  // Якщо шрифти ще не завантажені, сторінки намалюються запасним Georgia й залишаться в кеші.
  // Дочікуємось шрифтів, скидаємо кеш і змушуємо перемалювати розворот.
  useEffect(() => {
    if (!active || fontsAlreadyLoaded()) return;
    let cancelled = false;
    loadBookFonts().then(() => {
      if (cancelled) return;
      persistentCanvasCache.clear();
      setPages((p) => (p.length ? p.slice() : p));
    });
    return () => {
      cancelled = true;
    };
  }, [active]);

  // Масштаб canvas залежить від розміру вікна: при суттєвій зміні перемальовуємо розворот
  useEffect(() => {
    if (!active) return;
    let lastScale = getRenderScale();
    let timer: ReturnType<typeof setTimeout> | null = null;
    const onResize = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        const next = getRenderScale();
        if (next !== lastScale) {
          lastScale = next;
          persistentCanvasCache.clear();
          setPages((p) => (p.length ? p.slice() : p));
        }
      }, 300);
    };
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
      if (timer) clearTimeout(timer);
    };
  }, [active]);

  useEffect(() => {
    if (!bookRecord || !active) return;

    if (bookRecord.parsedPages && bookRecord.parsedPages.length > 0) {
      setPages(bookRecord.parsedPages);
      setToc(bookRecord.toc || []);

      if (bookRecord.progress && bookRecord.progress > 0) {
        const estTotal = bookRecord.pageCount || bookRecord.parsedPages.length;
        const target = Math.max(0, Math.floor((bookRecord.progress / 100) * estTotal));
        const safeTarget = target % 2 === 0 ? target : target - 1;
        setCurrentPage(Math.max(0, safeTarget));
      } else {
        setCurrentPage(0);
      }
    }
  }, [bookRecord?.id, active]);

  const jumpToTocItem = useCallback(
    (item: TocItem) => {
      const targetPage = item.pageNumber != null ? item.pageNumber - 1 : 0;
      const safeTarget = targetPage % 2 === 0 ? targetPage : targetPage - 1;
      const clamped = Math.max(0, Math.min(safeTarget, pages.length > 0 ? pages.length - 2 : 0));

      setCurrentPage(clamped);
      debouncedSaveProgress(clamped, totalEstimatedPages);
    },
    [debouncedSaveProgress, pages.length, totalEstimatedPages]
  );

  return {
    pages,
    currentPage,
    setCurrentPage,
    totalEstimatedPages,
    debouncedSaveProgress,
    toc,
    jumpToTocItem,
    needsReparse,
  };
}
