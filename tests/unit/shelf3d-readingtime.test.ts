import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BookRecord, TocItem } from '../../src/db';
import { STYLE_ITALIC, STYLE_NOTE, wrapStyled } from '../../src/components/shelf3d/richText';
import {
  chapterEnd,
  chapterStarts,
  DEFAULT_WPM,
  loadReadingSpeed,
  pageWordCounts,
  READING_SPEED_KEY,
  saveReadingSpeed,
  splitDuration,
  updateSpeed,
  wordsBetween,
} from '../../src/components/shelf3d/readingTime';
import { useReadingTimeLeft } from '../../src/components/shelf3d/useReadingTime';
import type { RenderBookPage } from '../../src/components/shelf3d/useBookPages';

const textPage = (...lines: string[]): RenderBookPage => ({ items: [{ type: 'text', lines }] });
/** Сторінка з n словами */
const wordsPage = (n: number): RenderBookPage => textPage(Array.from({ length: n }, (_, i) => `слово${i}`).join(' '));
const tocItem = (label: string, pageNumber?: number): TocItem => ({ id: label, label, href: '', spineIndex: 0, pageNumber });

describe('pageWordCounts', () => {
  it('counts the words of the main text only, a hyphenated word once', () => {
    const pages: RenderBookPage[] = [
      textPage(`${wrapStyled('Пейшенс', STYLE_ITALIC)}${wrapStyled('1', STYLE_NOTE)} сказала — це`, 'було учнем убив-', 'ці у замку.'),
      { items: [{ type: 'image', dataUrl: 'x' }] },
      { items: [] },
    ];
    // Пейшенс сказала це було учнем убивці у замку («—» — не слово, маркер примітки — теж)
    expect(pageWordCounts(pages)).toEqual([8, 0, 0]);
  });
});

describe('chapter bounds', () => {
  const starts = chapterStarts([tocItem('Пролог', 1), tocItem('Частина', 11), tocItem('1', 11), tocItem('2', 30), tocItem('без сторінки')]);

  it('takes the chapter starts from the contents, sorted, once each', () => {
    expect(starts).toEqual([0, 10, 29]);
    expect(chapterStarts(undefined)).toEqual([]);
  });

  it('ends the chapter at the next start, or at the end of the book', () => {
    expect(chapterEnd(starts, 12, 50)).toEqual({ end: 29, isBookEnd: false });
    // наступний розділ починається на правій сторінці розвороту: цей кінчається на лівій
    expect(chapterEnd(starts, 28, 50)).toEqual({ end: 29, isBookEnd: false });
    expect(chapterEnd(starts, 30, 50)).toEqual({ end: 50, isBookEnd: true });
    expect(chapterEnd([], 0, 50)).toEqual({ end: 50, isBookEnd: true });
    expect(wordsBetween([5, 6, 7, 8], 1, 3)).toBe(13);
    expect(wordsBetween([5, 6, 7, 8], 2, 99)).toBe(15);
  });
});

describe('reading speed', () => {
  const start = { wpm: DEFAULT_WPM, samples: 0 };

  it('learns from a read spread, the first ones weighing more', () => {
    // 400 слів за 1 хв = 400 слів/хв: перший замір — навпіл із середньою
    const one = updateSpeed(start, 400, 60000);
    expect(one).toEqual({ wpm: 300, samples: 1 });
    let s = one;
    for (let i = 0; i < 40; i++) s = updateSpeed(s, 400, 60000);
    expect(s.wpm).toBeCloseTo(400, 0);
  });

  it('ignores flipping through, walking away and nearly empty spreads', () => {
    expect(updateSpeed(start, 400, 2000)).toBe(start); // менше 3 с
    expect(updateSpeed(start, 400, 10000)).toBe(start); // 2400 слів/хв — гортав
    expect(updateSpeed(start, 400, 30 * 60000)).toBe(start); // відійшов
    expect(updateSpeed(start, 40, 20000)).toBe(start); // майже порожній розворот
  });

  it('keeps the speed in localStorage and starts from the average without it', () => {
    localStorage.removeItem(READING_SPEED_KEY);
    expect(loadReadingSpeed()).toEqual(start);
    saveReadingSpeed({ wpm: 231.27, samples: 7 });
    expect(loadReadingSpeed()).toEqual({ wpm: 231.3, samples: 7 });
    localStorage.setItem(READING_SPEED_KEY, '{oops');
    expect(loadReadingSpeed()).toEqual(start);
    localStorage.removeItem(READING_SPEED_KEY);
  });

  it('splits a duration for the label', () => {
    expect(splitDuration(0.6)).toEqual({ kind: 'less' });
    expect(splitDuration(1.2)).toEqual({ kind: 'minutes', m: 1 });
    expect(splitDuration(59.6)).toEqual({ kind: 'hours', h: 1, m: 0 });
    expect(splitDuration(125)).toEqual({ kind: 'hours', h: 2, m: 5 });
  });
});

describe('useReadingTimeLeft', () => {
  let now = 0;
  beforeEach(() => {
    localStorage.removeItem(READING_SPEED_KEY);
    now = 1000;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.removeItem(READING_SPEED_KEY);
  });

  // 10 сторінок по 100 слів; розділи з 1-ї і 5-ї сторінки
  const book = {
    id: 1,
    uuid: 'book-a',
    title: 'Книжка',
    author: '',
    progress: 0,
    lastRead: new Date(0),
    parsedPages: Array.from({ length: 10 }, () => wordsPage(100)),
    toc: [tocItem('1', 1), tocItem('2', 5)],
  } as BookRecord;

  it('tells the time to the end of the chapter and learns the pace from forward page turns', () => {
    const { result, rerender } = renderHook(({ spread }) => useReadingTimeLeft(book, spread), { initialProps: { spread: 0 } });
    // до кінця розділу 4 сторінки = 400 слів при 200 слів/хв
    expect(result.current).toMatchObject({ chapterMinutes: 2, isBookEnd: false, bookMinutes: 5, samples: 0 });

    // розворот (200 слів) прочитано за 30 с — 400 слів/хв; перший замір — навпіл із середньою
    now += 30000;
    rerender({ spread: 2 });
    expect(result.current).toMatchObject({ wpm: 300, samples: 1 });
    expect(result.current!.chapterMinutes).toBeCloseTo(200 / 300, 9);
    expect(JSON.parse(localStorage.getItem(READING_SPEED_KEY)!)).toEqual({ wpm: 300, samples: 1 });

    // стрибок (зміст, пошук) — не замір
    now += 30000;
    rerender({ spread: 6 });
    expect(result.current).toMatchObject({ samples: 1, isBookEnd: true });
  });

  it('does not count the time while the window is in the background', () => {
    const { result, rerender } = renderHook(({ spread }) => useReadingTimeLeft(book, spread), { initialProps: { spread: 0 } });
    now += 20000;
    act(() => {
      window.dispatchEvent(new Event('blur'));
    });
    now += 10 * 60000; // відійшов на 10 хвилин
    act(() => {
      window.dispatchEvent(new Event('focus'));
    });
    now += 10000;
    rerender({ spread: 2 });
    // враховано 30 с, а не 10½ хв: 200 слів за 30 с = 400 слів/хв
    expect(result.current).toMatchObject({ wpm: 300, samples: 1 });
  });

  it('shows nothing for a book without text', () => {
    const scans = { ...book, uuid: 'scan', parsedPages: [{ items: [{ type: 'image', dataUrl: 'x' }] }] } as BookRecord;
    const { result } = renderHook(() => useReadingTimeLeft(scans, 0));
    expect(result.current).toBeNull();
    const { result: none } = renderHook(() => useReadingTimeLeft(null, 0));
    expect(none.current).toBeNull();
  });
});
