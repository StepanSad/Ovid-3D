/**
 * Плавні зміни на нерухомому розвороті. Позначки «запечені» в полотно сторінки, тож перехід — це стара версія
 * сторінки поверх нової, що тане (обидві малюються тим самим матеріалом — кольори збігаються тон у тон):
 *   • та сама сторінка змінилась (гумка, нотатка, Ctrl+Z, пошук) — стара тане над новою;
 *   • перескочили на іншу сторінку (пошук, зміст, закладка) — знайдене пошуком проступає маркером;
 *   • перегорнули, відкрили іншу книжку, зміст, або виділення ще тягнуть мишею — без переходу.
 * Без DOM — щоб тестувати.
 */
import type { PageHighlight } from './bookSearch';

/** Скільки триває перехід (с) */
export const MARK_FADE_S = 0.3;

export type SpreadTransition = 'none' | 'crossfade' | 'reveal';

export interface ShownSpread {
  book: string | undefined;
  /** Лівий аркуш розвороту */
  spread: number;
  toc: boolean;
}

/** Як показати новий стан розвороту; live — позначку саме тягнуть мишею (тоді без переходу, щоб не відставала) */
export function spreadTransition(prev: ShownSpread | null, next: ShownSpread, live: boolean): SpreadTransition {
  if (!prev || prev.book !== next.book || prev.toc || next.toc) return 'none';
  if (prev.spread === next.spread) return live ? 'none' : 'crossfade';
  return 'reveal';
}

/** Непрозорість старої сторінки за частку t переходу: м'який початок і кінець */
export function fadeOpacity(t: number): number {
  const p = Math.min(1, Math.max(0, t));
  return 1 - p * p * (3 - 2 * p);
}

/** Чи є на сторінці знайдене пошуком (позначки без kind) */
export function hasSearchMarks(marks: PageHighlight[] | undefined): boolean {
  return !!marks?.some((m) => m.kind == null);
}

/** Позначки сторінки без знайденого пошуком — з них починається прояв маркера після перескоку */
export function withoutSearchMarks(marks: PageHighlight[] | undefined): PageHighlight[] | undefined {
  return marks?.filter((m) => m.kind != null);
}
