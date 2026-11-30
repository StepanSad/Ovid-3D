/**
 * Вага посилки й оплата за вагою: як на пошті — скільки кілограмів, стільки марок (1 марка «Моря» чи «Саду» = 1 кг).
 * Вагу рахуємо з книжок: палітурка й трохи паперу на кожну сторінку; сторінок не знаємо — відновлюємо їх із товщини
 * корінця (тією самою формулою, якою полиця рахує товщину зі сторінок). Чиста математика — для тестів.
 */

import { isDestination, isPostage, isService } from './parcelStamps';

/** Палітурка й обкладинка, кг */
const BINDING_KG = 0.12;
/** Одна сторінка, кг */
const PAGE_KG = 0.001;

/** Скільки сторінок за товщиною корінця (обернене до calculateSpineRatio на полиці: 0.08 + сторінки / 1000 × 0.2) */
export function pagesFromSpine(spineRatio: number): number {
  return Math.max(50, (spineRatio - 0.08) * 5000);
}

/** Вага однієї книжки, кг */
export function bookWeightKg(book: { pageCount?: number | null; spineRatio?: number | null }): number {
  const pages = book.pageCount && book.pageCount > 0 ? book.pageCount : pagesFromSpine(book.spineRatio || 0.18);
  return BINDING_KG + Math.max(50, pages) * PAGE_KG;
}

/** Вага посилки, цілими кілограмами вгору (як на пошті), щонайменше 1 кг */
export function parcelWeightKg(books: readonly { pageCount?: number | null; spineRatio?: number | null }[]): number {
  const total = books.reduce((sum, b) => sum + bookWeightKg(b), 0);
  return Math.max(1, Math.ceil(total - 1e-9));
}

/** Скільки кілограмів уже оплачено: кожна марка «Моря» й «Саду» — 1 кг (звична «Овід · Пошта» теж) */
export function weightPaid(stamps: readonly { id: string }[]): number {
  return stamps.filter((s) => isPostage(s.id)).length;
}

/** Куди посилка: марка з «Подорожей» на коробці (одна; немає — не вибрано) */
export function destinationOf(stamps: readonly { id: string }[]): string | null {
  return stamps.find((s) => isDestination(s.id))?.id ?? null;
}

/** Хто доставляє: наліпка з «Доставки» на коробці (одна; немає — не вибрано) */
export function serviceOf(stamps: readonly { id: string }[]): string | null {
  return stamps.find((s) => isService(s.id))?.id ?? null;
}
