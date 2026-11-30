/**
 * Скільки лишилося до кінця розділу: слова на сторінках від поточного розвороту до початку наступного розділу
 * (записи змісту), поділені на швидкість читання.
 *
 * Швидкість міряємо самі: скільки часу людина пробула на розвороті, коли перегортає вперед на наступний.
 * Стрибки (зміст, пошук, закладки), гортання назад, майже порожні розвороти й явно непридатні заміри
 * (прогортав за секунду чи відійшов на пів години) не рахуються. Без DOM — щоб тестувати
 * (localStorage — лише в load/saveReadingSpeed).
 */
import type { TocItem } from '../../db';
import type { RenderBookPage } from './useBookPages';
import { lineSearchText } from './bookSearch';

const WORD = /[\p{L}\p{N}]/u;
const HYPHEN_END = /\p{L}-$/u;
const LETTER_START = /^\p{L}/u;

/** Слова основного тексту на кожній сторінці; слово, перенесене через рядок («сло-» / «во»), — одне */
export function pageWordCounts(pages: RenderBookPage[]): number[] {
  return pages.map((page) => {
    let words = 0;
    for (const item of page?.items ?? []) {
      if (item.type !== 'text' || !item.lines) continue;
      const lines = item.lines.map((line) => lineSearchText(line).text);
      for (let i = 0; i < lines.length; i++) {
        for (const token of lines[i].split(/\s+/)) if (WORD.test(token)) words++;
        if (HYPHEN_END.test(lines[i]) && LETTER_START.test(lines[i + 1] ?? '')) words--;
      }
    }
    return words;
  });
}

/** Сторінки (від 0), з яких починаються розділи за змістом, — по зростанню, без повторів */
export function chapterStarts(toc: TocItem[] | undefined): number[] {
  const starts = new Set<number>();
  for (const item of toc ?? []) if (item.pageNumber != null && item.pageNumber >= 1) starts.add(item.pageNumber - 1);
  return Array.from(starts).sort((a, b) => a - b);
}

/**
 * Де кінчається розділ, який читаєш на розвороті (spread — його ліва сторінка): перша сторінка наступного розділу.
 * Якщо далі розділів немає — кінець книжки.
 */
export function chapterEnd(starts: number[], spread: number, total: number): { end: number; isBookEnd: boolean } {
  const next = starts.find((s) => s > spread);
  return next == null || next >= total ? { end: total, isBookEnd: true } : { end: next, isBookEnd: false };
}

/** Слова на сторінках [from, to) */
export function wordsBetween(words: number[], from: number, to: number): number {
  let n = 0;
  for (let i = Math.max(0, from); i < Math.min(to, words.length); i++) n += words[i];
  return n;
}

export interface ReadingSpeed {
  /** Слів за хвилину */
  wpm: number;
  /** Скільки замірів уже враховано */
  samples: number;
}

/** Поки замірів немає: середня швидкість читання художнього тексту */
export const DEFAULT_WPM = 200;
const MIN_SPREAD_WORDS = 80;
const MIN_SPREAD_MS = 3000;
const MIN_WPM = 60;
const MAX_WPM = 700;

/**
 * Швидкість після розвороту, прочитаного за ms. Перші заміри важать більше (поки швидкість невідома),
 * далі — плавне середнє. Непридатний замір повертає ту саму швидкість (той самий об'єкт).
 */
export function updateSpeed(speed: ReadingSpeed, words: number, ms: number): ReadingSpeed {
  if (words < MIN_SPREAD_WORDS || ms < MIN_SPREAD_MS) return speed;
  const wpm = words / (ms / 60000);
  if (wpm < MIN_WPM || wpm > MAX_WPM) return speed;
  const k = Math.max(0.15, 1 / (speed.samples + 2));
  return { wpm: speed.wpm + (wpm - speed.wpm) * k, samples: speed.samples + 1 };
}

export const READING_SPEED_KEY = 'ovid_reading_speed';

export function loadReadingSpeed(): ReadingSpeed {
  try {
    const raw = JSON.parse(localStorage.getItem(READING_SPEED_KEY) || 'null');
    if (raw && Number.isFinite(raw.wpm) && raw.wpm > 0) return { wpm: raw.wpm, samples: Math.max(0, raw.samples | 0) };
  } catch {
    /* сховище недоступне чи запис зіпсований — починаємо з середньої швидкості */
  }
  return { wpm: DEFAULT_WPM, samples: 0 };
}

export function saveReadingSpeed(speed: ReadingSpeed): void {
  try {
    localStorage.setItem(READING_SPEED_KEY, JSON.stringify({ wpm: Math.round(speed.wpm * 10) / 10, samples: speed.samples }));
  } catch {
    /* не збереглося — наступного разу знову з середньої */
  }
}

/** Тривалість для підпису: менше хвилини, хвилини (≥ 1) або години й хвилини */
export type Duration = { kind: 'less' } | { kind: 'minutes'; m: number } | { kind: 'hours'; h: number; m: number };

export function splitDuration(minutes: number): Duration {
  if (!(minutes >= 1)) return { kind: 'less' };
  const total = Math.round(minutes);
  if (total < 60) return { kind: 'minutes', m: total };
  return { kind: 'hours', h: Math.floor(total / 60), m: total % 60 };
}
