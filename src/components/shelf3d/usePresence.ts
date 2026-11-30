// Плавне закривання панелей читання (шухляди пошуку й нотаток, картка нотатки). Відкриваються вони CSS-анімацією
// на появі; щоб так само плавно закриватися, панель лишається на екрані ще трохи після того, як її прибрали, з
// класом closing (анімація зникання), і лише тоді зникає з DOM.
import React, { useCallback, useEffect, useRef, useState } from 'react';

/** Скільки панель ще на екрані після закриття (мс) — трохи довше за CSS-анімацію .closing (0.2 с) */
export const PANEL_EXIT_MS = 220;

/**
 * Що малювати: value — поточне (null / undefined / false — панель закрита). Після закриття ще `ms` повертає
 * останнє показане з closing: true; нове значення показується одразу, навіть посеред зникання.
 */
export function usePresence<T>(value: T | null | undefined | false, ms: number): { value: T | null; closing: boolean } {
  const present = value != null && value !== false;
  const [kept, setKept] = useState<T | null>(present ? (value as T) : null);
  // похідний стан (так React радить зберігати те, що було на попередньому рендері): одразу перерендерить
  if (present && kept !== value) setKept(value as T);
  useEffect(() => {
    if (present || kept == null) return;
    const timer = window.setTimeout(() => setKept(null), ms);
    return () => window.clearTimeout(timer);
  }, [present, kept, ms]);
  if (present) return { value: value as T, closing: false };
  return { value: kept, closing: kept != null };
}

/**
 * Ref для кореня панелі: передає вузол далі (outer) і, щойно панель почала зникати, знімає з неї фокус — щоб
 * клавіші знову гортали книжку, а не йшли в поле, яке от-от зникне.
 */
export function useClosingRoot<E extends HTMLElement>(closing: boolean, outer?: React.Ref<E>): React.RefCallback<E> {
  const node = useRef<E | null>(null);
  useEffect(() => {
    const el = node.current;
    if (!closing || !el) return;
    const active = document.activeElement;
    if (active instanceof HTMLElement && el.contains(active)) active.blur();
  }, [closing]);
  return useCallback(
    (el: E | null) => {
      node.current = el;
      if (typeof outer === 'function') outer(el);
      else if (outer) (outer as React.MutableRefObject<E | null>).current = el;
    },
    [outer]
  );
}
