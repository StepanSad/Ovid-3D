/**
 * Пошук у тексті книжки — по вже зверстаних сторінках (bookRecord.parsedPages), без мережі.
 *
 * Текст збирається з рядків сторінок так, як його читають: слова через пробіл, без керівних символів стилю
 * (richText.ts) і без маркерів приміток. Перенесене слово («убив-» + «ці») склеюється назад, абзац, що переходить
 * на наступну сторінку, — теж. Для кожного шматка тексту відомо, з якого рядка якої сторінки він узявся, тож збіг
 * можна підсвітити просто на папері (PageHighlight; малювання — в useBookPages.ts).
 *
 * Без залежностей від DOM/canvas — щоб тестувати.
 */
import type { RenderBookPage } from './useBookPages';
import { STYLE_NOTE } from './richText';

const PUA = 0xe000;

/** Рядок сторінки, з якого взято шматок тексту */
export interface LineRef {
  /** Індекс сторінки (від 0) */
  page: number;
  /** body — елемент сторінки items[block]; note — примітка внизу notes[block] */
  area: 'body' | 'note';
  block: number;
  line: number;
}

/** Підсвітка на сторінці: діапазон [from, to) у пошуковому тексті рядка (lineSearchText). */
export interface PageHighlight {
  area: 'body' | 'note';
  block: number;
  line: number;
  from: number;
  to: number;
  /** Поточний збіг — яскравіший маркер */
  strong?: boolean;
  /** Позначка читача (annotations.ts) або виділення, яке ще тягнуть мишею; без kind — збіг пошуку */
  kind?: 'highlight' | 'underline' | 'strike' | 'note' | 'select';
  /** Колір позначки читача */
  color?: string;
  /** Нотатка на полях (kind 'note'): її id і текст, що пишеться на полі біля рядка */
  id?: string;
  note?: string;
}

export interface SearchHit {
  /** Сторінка, де збіг починається (індекс від 0) */
  page: number;
  /** Діапазон у тексті книжки (BookSearchIndex.text) */
  start: number;
  end: number;
  snippet: { before: string; match: string; after: string };
}

export interface LineSearchText {
  /** Слова рядка через один пробіл: без керівних символів, маркерів приміток, м'яких переносів і наголосів */
  text: string;
  /** raw[i] — індекс i-го символу text у сирому рядку */
  raw: number[];
}

interface Piece {
  ref: LineRef;
  /** Початок шматка в тексті книжки */
  start: number;
  length: number;
  /** Рядок закінчувався знаком переносу: його не взято в шматок, а наступний рядок приклеєно впритул */
  hyphen: boolean;
}

export interface BookSearchIndex {
  /** Текст книжки як є (для уривків у списку результатів) */
  text: string;
  /** Той самий текст, зведений для пошуку (foldText): та сама довжина, символ у символ */
  folded: string;
  pieces: Piece[];
}

/** Скільки збігів щонайбільше збирати: далі пошук зупиняється (запит із пари літер у товстій книжці) */
export const MAX_HITS = 5000;

/** Пошуковий текст рядка сторінки і відповідність його символів сирому рядку. */
export function lineSearchText(line: string): LineSearchText {
  let text = '';
  const raw: number[] = [];
  let style = 0;
  for (let i = 0; i < line.length; i++) {
    const code = line.charCodeAt(i);
    const k = code - PUA;
    if (k >= 1 && k <= 7) {
      style = k;
      continue;
    }
    if (k === 0) {
      style = 0;
      continue;
    }
    // Маркер примітки («Пейшенс¹») у пошуковий текст не входить: інакше «Пейшенс» не знайшлося б
    if (style & STYLE_NOTE) continue;
    // М'який перенос із самої книжки й наголоси (акут, гравіс) не заважають шукати слово
    if (code === 0xad || code === 0x301 || code === 0x300) continue;
    const ch = line[i];
    // Пробіл на місці вилученого маркера не подвоюється
    if (ch === ' ' && (text.length === 0 || text.endsWith(' '))) continue;
    text += ch;
    raw.push(i);
  }
  while (text.endsWith(' ')) {
    text = text.slice(0, -1);
    raw.pop();
  }
  return { text, raw };
}

/** Рядок закінчується знаком переносу (між літерами), а не, скажімо, тире чи «дво-» перед пробілом */
function endsWithHyphenation(text: string): boolean {
  return text.length >= 2 && text.endsWith('-') && /\p{L}/u.test(text[text.length - 2]);
}

/**
 * Зводить символ для пошуку, завжди один в один (щоб позиції збігалися з текстом книжки): малі літери,
 * усі апострофи — «'», лапки — «"», нерозривні й вузькі пробіли — звичайний пробіл, «ё» — «е».
 */
function foldChar(ch: string): string {
  switch (ch) {
    case ' ':
    case ' ':
    case ' ':
    case ' ':
    case '\t':
      return ' ';
    case '’':
    case 'ʼ':
    case '‘':
    case '`':
    case '´':
    case 'ʹ':
    case '′':
      return "'";
    case '«':
    case '»':
    case '“':
    case '”':
    case '„':
      return '"';
    case '‐':
    case '‑':
      return '-';
    case 'ё':
    case 'Ё':
      return 'е';
  }
  const lower = ch.toLowerCase();
  return lower.length === 1 ? lower : ch;
}

export function foldText(s: string): string {
  let out = '';
  for (let i = 0; i < s.length; i++) out += foldChar(s[i]);
  return out;
}

/** Запит так, як його шукатимуть: без країв і з одним пробілом між словами */
export function foldQuery(query: string): string {
  return foldText(query.trim().replace(/\s+/g, ' '));
}

/** Збирає текст книжки з зверстаних сторінок: спершу весь основний текст, далі всі примітки. */
export function buildSearchIndex(pages: RenderBookPage[]): BookSearchIndex {
  let text = '';
  const pieces: Piece[] = [];

  const push = (ref: LineRef, lineText: string, joiner: string): boolean => {
    const hyphen = endsWithHyphenation(lineText);
    const body = hyphen ? lineText.slice(0, -1) : lineText;
    if (text.length > 0) text += joiner;
    pieces.push({ ref, start: text.length, length: body.length, hyphen });
    text += body;
    return hyphen;
  };

  // Основний текст. Абзац, що не закінчився на сторінці (endsParagraph === false), продовжується
  // наступним текстовим елементом — через пробіл або впритул після переносу.
  let continuing = false;
  let lastHyphen = false;
  pages.forEach((page, p) => {
    (page?.items ?? []).forEach((item, b) => {
      if (item.type !== 'text' || !item.lines) return;
      let first = true;
      item.lines.forEach((line, l) => {
        const lt = lineSearchText(line).text;
        if (!lt) return;
        const joiner = first && !continuing ? '\n' : lastHyphen ? '' : ' ';
        lastHyphen = push({ page: p, area: 'body', block: b, line: l }, lt, joiner);
        first = false;
      });
      continuing = item.endsParagraph === false && !item.isHeading;
      if (!continuing) lastHyphen = false;
    });
  });

  // Примітки: кожна — окремий абзац
  pages.forEach((page, p) => {
    (page?.notes ?? []).forEach((note, n) => {
      let first = true;
      let hyph = false;
      note.lines.forEach((line, l) => {
        const lt = lineSearchText(line).text;
        if (!lt) return;
        hyph = push({ page: p, area: 'note', block: n, line: l }, lt, first ? '\n' : hyph ? '' : ' ');
        first = false;
      });
    });
  });

  return { text, folded: foldText(text), pieces };
}

/** Індекс останнього шматка, що починається не пізніше pos */
export function pieceIndexAt(index: BookSearchIndex, pos: number): number {
  const { pieces } = index;
  let lo = 0;
  let hi = pieces.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (pieces[mid].start <= pos) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/** Уривок навколо збігу — в межах абзацу, обрізаний по словах */
function makeSnippet(text: string, start: number, end: number): SearchHit['snippet'] {
  const paraStart = text.lastIndexOf('\n', start - 1) + 1;
  const nl = text.indexOf('\n', end);
  const paraEnd = nl < 0 ? text.length : nl;
  let b = Math.max(paraStart, start - 48);
  if (b > paraStart) {
    const sp = text.indexOf(' ', b);
    if (sp >= 0 && sp < start) b = sp + 1;
  }
  let e = Math.min(paraEnd, end + 72);
  if (e < paraEnd) {
    const sp = text.lastIndexOf(' ', e);
    if (sp > end) e = sp;
  }
  return {
    before: (b > paraStart ? '…' : '') + text.slice(b, start),
    match: text.slice(start, end),
    after: text.slice(end, e) + (e < paraEnd ? '…' : ''),
  };
}

/** Усі збіги запиту, по порядку сторінок (на сторінці — спершу основний текст, потім примітки). */
export function searchBook(index: BookSearchIndex, query: string): SearchHit[] {
  const q = foldQuery(query);
  if (q.length < 2 || index.pieces.length === 0) return [];
  const found: { start: number; page: number; note: boolean }[] = [];
  let from = 0;
  while (found.length < MAX_HITS) {
    const i = index.folded.indexOf(q, from);
    if (i < 0) break;
    const ref = index.pieces[pieceIndexAt(index, i)].ref;
    found.push({ start: i, page: ref.page, note: ref.area === 'note' });
    from = i + q.length;
  }
  found.sort((a, b) => a.page - b.page || Number(a.note) - Number(b.note) || a.start - b.start);
  return found.map((f) => ({
    page: f.page,
    start: f.start,
    end: f.start + q.length,
    snippet: makeSnippet(index.text, f.start, f.start + q.length),
  }));
}

/**
 * Позначки на рядках сторінок для діапазону [start, end) тексту книжки — додаються в map (сторінка → позначки).
 * Діапазон може йти через кілька рядків і сторінок; перенесене слово позначається разом зі знаком переносу.
 */
export function rangeHighlights(
  index: BookSearchIndex,
  start: number,
  end: number,
  extra: Pick<PageHighlight, 'strong' | 'kind' | 'color' | 'id' | 'note'> = {},
  map: Map<number, PageHighlight[]> = new Map()
): Map<number, PageHighlight[]> {
  if (index.pieces.length === 0 || end <= start) return map;
  for (let k = pieceIndexAt(index, start); k < index.pieces.length; k++) {
    const pc = index.pieces[k];
    if (pc.start >= end) break;
    const from = Math.max(start, pc.start) - pc.start;
    let to = Math.min(end, pc.start + pc.length) - pc.start;
    if (to <= from) continue;
    // слово перенесено: маркер іде й по знаку переносу
    if (pc.hyphen && to === pc.length && end > pc.start + pc.length) to += 1;
    let list = map.get(pc.ref.page);
    if (!list) map.set(pc.ref.page, (list = []));
    list.push({ area: pc.ref.area, block: pc.ref.block, line: pc.ref.line, from, to, ...extra });
  }
  return map;
}

/** Підсвітка збігів по сторінках; current — індекс поточного збігу (яскравіший маркер). */
export function hitHighlights(index: BookSearchIndex, hits: SearchHit[], current: number | null): Map<number, PageHighlight[]> {
  const map = new Map<number, PageHighlight[]>();
  hits.forEach((hit, i) => {
    rangeHighlights(index, hit.start, hit.end, { strong: i === current }, map);
  });
  return map;
}
