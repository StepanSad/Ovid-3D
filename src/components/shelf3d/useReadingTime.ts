/**
 * Час до кінця розділу й книжки для книжки, яку читаєш (див. readingTime.ts).
 * Міряє, скільки людина пробула на розвороті: час іде, лише поки вікно на виду й у фокусі.
 * Коли перегорнули вперед на наступний розворот, замір оновлює швидкість читання (вона одна на всі книжки
 * й зберігається в localStorage).
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import type { BookRecord } from '../../db';
import {
  chapterEnd,
  chapterStarts,
  loadReadingSpeed,
  pageWordCounts,
  saveReadingSpeed,
  updateSpeed,
  wordsBetween,
} from './readingTime';

export interface ReadingTimeLeft {
  /** Хвилин до кінця розділу (або книжки, якщо далі розділів немає) */
  chapterMinutes: number;
  /** Розділ — останній: «до кінця книжки» */
  isBookEnd: boolean;
  bookMinutes: number;
  wpm: number;
  /** Скільки замірів у швидкості: поки мало, це ще середня швидкість, а не власна */
  samples: number;
}

/** Скільки треба замірів, щоб швидкість уже вважалася своєю */
export const OWN_SPEED_SAMPLES = 3;

export function useReadingTimeLeft(book: BookRecord | null, spread: number): ReadingTimeLeft | null {
  const uuid = book?.uuid ?? null;
  const pages = book?.parsedPages;
  const toc = book?.toc;
  const words = useMemo(() => pageWordCounts(pages ?? []), [pages]);
  const starts = useMemo(() => chapterStarts(toc), [toc]);
  const wordsRef = useRef(words);
  wordsRef.current = words;

  const [speed, setSpeed] = useState(loadReadingSpeed);
  const speedRef = useRef(speed);

  // Час на поточному розвороті: накопичене + відлік від since (null — вікно сховане чи без фокусу)
  const timer = useRef<{ uuid: string | null; spread: number; active: number; since: number | null }>({
    uuid: null,
    spread: -1,
    active: 0,
    since: null,
  });

  useEffect(() => {
    const t = timer.current;
    const now = performance.now();
    if (uuid && t.uuid === uuid && spread === t.spread + 2) {
      const ms = t.active + (t.since != null ? now - t.since : 0);
      const w = (wordsRef.current[t.spread] ?? 0) + (wordsRef.current[t.spread + 1] ?? 0);
      const next = updateSpeed(speedRef.current, w, ms);
      if (next !== speedRef.current) {
        speedRef.current = next;
        setSpeed(next);
        saveReadingSpeed(next);
      }
    }
    timer.current = { uuid, spread, active: 0, since: document.visibilityState === 'visible' ? now : null };
  }, [uuid, spread]);

  useEffect(() => {
    const pause = () => {
      const t = timer.current;
      if (t.since == null) return;
      t.active += performance.now() - t.since;
      t.since = null;
    };
    const resume = () => {
      const t = timer.current;
      if (t.since == null && document.visibilityState === 'visible') t.since = performance.now();
    };
    const onVisibility = () => (document.visibilityState === 'visible' ? resume() : pause());
    window.addEventListener('blur', pause);
    window.addEventListener('focus', resume);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('blur', pause);
      window.removeEventListener('focus', resume);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);

  return useMemo(() => {
    if (!uuid || words.length === 0) return null;
    const bookWords = wordsBetween(words, spread, words.length);
    // Без тексту (PDF-скани, самі ілюстрації) рахувати нічого
    if (bookWords === 0) return null;
    const { end, isBookEnd } = chapterEnd(starts, spread, words.length);
    return {
      chapterMinutes: wordsBetween(words, spread, end) / speed.wpm,
      isBookEnd,
      bookMinutes: bookWords / speed.wpm,
      wpm: speed.wpm,
      samples: speed.samples,
    };
  }, [uuid, words, starts, spread, speed]);
}
