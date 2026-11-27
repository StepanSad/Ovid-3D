/**
 * Пошук сторінок власного змісту PDF. У застосунку вже є свій зміст (з закладок PDF), тож ці сторінки
 * з книги прибираємо. Файл без залежностей від pdf.js — щоб його можна було тестувати.
 */

/** Заголовки змісту (після нормалізації: нижній регістр, лише літери). */
const CONTENTS_HEADINGS = new Set([
  'зміст',
  'змiст',
  'зміствсі',
  'зміствсе',
  'змістк',
  'contents',
  'tableofcontents',
  'tableofcontent',
  'оглавление',
  'содержание',
]);

export function normalizeHeading(s: string): string {
  return s.toLowerCase().replace(/[^\p{L}]/gu, '');
}

/** Текст — заголовок змісту («Зміст», «Contents», «Table of Contents»…). */
export function isContentsHeading(s: string): boolean {
  return CONTENTS_HEADINGS.has(normalizeHeading(s));
}

/** Рядок закінчується номером сторінки: «Розділ 3 .... 45», «Пролог 9». Саме число (або лише цифри) не рахується. */
export function endsWithPageNumber(line: string): boolean {
  const t = line.trim();
  return /\p{L}.*[\s.…]\d{1,4}$/u.test(t);
}

export interface ContentsInfo {
  heading: boolean;
  numeric: number;
  total: number;
}

export function analyzeContentsPage(lines: string[]): ContentsInfo {
  const clean = lines.map((l) => l.trim()).filter(Boolean);
  const heading = clean.slice(0, 4).some((l) => CONTENTS_HEADINGS.has(normalizeHeading(l)));
  return { heading, numeric: clean.filter(endsWithPageNumber).length, total: clean.length };
}

/** Сторінка з заголовком «Зміст» і щонайменше кількома рядками з номерами сторінок. */
const isContentsStart = (i: ContentsInfo) => i.heading && i.numeric >= 3;
/** Продовження змісту без заголовка: більшість рядків закінчується номером. */
const isContentsContinuation = (i: ContentsInfo) => i.numeric >= 6 && i.numeric / Math.max(1, i.total) >= 0.6;

/**
 * Номери сторінок (як у PDF, з 1), які є сторінками змісту. `pages` — кандидати (початок і кінець книги).
 * Зміст = сторінка з заголовком + суміжні сторінки-продовження.
 */
export function detectContentsPages(pages: { n: number; lines: string[] }[]): Set<number> {
  const infos = new Map<number, ContentsInfo>();
  for (const p of pages) infos.set(p.n, analyzeContentsPage(p.lines));

  const result = new Set<number>();
  infos.forEach((info, n) => {
    if (!isContentsStart(info)) return;
    result.add(n);
    [1, -1].forEach((dir) => {
      for (let m = n + dir; ; m += dir) {
        const next = infos.get(m);
        if (!next || !isContentsContinuation(next)) break;
        result.add(m);
      }
    });
  });
  return result;
}

export interface RawTocEntry {
  title: string;
  depth: number;
  /** Індекс сторінки книги (з 0) */
  pageIndex: number;
}

/**
 * Закладки PDF часто мають два записи на один розділ («Розділ 1» + «Народження в могилі») з однією
 * сторінкою — у змісті це виглядає дублем. Сусідні записи одного рівня з тією самою сторінкою
 * зливаємо в один: «Розділ 1. Народження в могилі».
 */
export function mergeSamePageEntries(entries: RawTocEntry[]): RawTocEntry[] {
  const out: RawTocEntry[] = [];
  for (const e of entries) {
    if (!e.title.trim()) continue; // запис без назви в змісті марний
    const prev = out[out.length - 1];
    if (prev && prev.depth === e.depth && prev.pageIndex === e.pageIndex) {
      const head = prev.title.trim().replace(/[.:—–-]\s*$/, '');
      // Регістр не чіпаємо: ЗАГОЛОВНІ літери не перетворити на звичайні, не зіпсувавши власні назви (Скілл, Кеттл)
      prev.title = `${head}. ${e.title.trim()}`;
    } else {
      out.push({ ...e });
    }
  }
  return out;
}

/** Які сторінки варто перевіряти: початок і кінець книги, де зазвичай стоїть зміст. */
export function contentsCandidates(first: number, total: number, window = 30): number[] {
  const out: number[] = [];
  for (let n = first; n <= total; n++) {
    if (n < first + window || n > total - window) out.push(n);
  }
  return out;
}

/**
 * Послідовність сторінок книги: `n` — сторінка PDF, `null` — порожня сторінка.
 *  - обкладинка (перші `coverPages` сторінок) замінюється порожніми сторінками;
 *  - кожен суцільний шматок прибраного змісту непарної довжини лишає одну порожню сторінку,
 *    щоб розвороти далі не зсунулись (PDF верстають розворотами; карта на два аркуші тощо).
 */
export function buildPageSequence(total: number, coverPages: number, contents: Set<number>): (number | null)[] {
  const seq: (number | null)[] = [];
  for (let i = 0; i < coverPages; i++) seq.push(null);
  let n = coverPages + 1;
  while (n <= total) {
    if (contents.has(n)) {
      let run = 0;
      while (n <= total && contents.has(n)) {
        run++;
        n++;
      }
      if (run % 2 === 1) seq.push(null);
    } else {
      seq.push(n);
      n++;
    }
  }
  return seq;
}

/**
 * Індекс сторінки книги (з 0) для кожної сторінки PDF (індекс = номер − 1).
 * Прибрані сторінки й обкладинка вказують на найближчу наступну справжню сторінку (або останню).
 */
export function pdfToBookIndex(total: number, seq: (number | null)[]): number[] {
  const indexOf = new Map<number, number>();
  seq.forEach((n, i) => {
    if (n !== null) indexOf.set(n, i);
  });
  const lastReal = Math.max(0, seq.length - 1);
  const map: number[] = new Array(total).fill(lastReal);
  let next = lastReal;
  for (let n = total; n >= 1; n--) {
    const idx = indexOf.get(n);
    if (idx !== undefined) next = idx;
    map[n - 1] = next;
  }
  return map;
}
