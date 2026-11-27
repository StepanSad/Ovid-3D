/**
 * Палітурка розкритої книги з однаковим видимим полем з усіх чотирьох боків.
 *
 * Картонки лежать ПОЗАДУ блоків сторінок: на глибині `depth`, різній для лівої й правої (товщина блоку зліва росте
 * з прочитаним, справа зменшується). Книга нахилена до камери, тож проста «компенсація масштабу» не годиться:
 * глибша картонка зсувається на екрані не лише до центру, а й убік (паралакс через нахил). Тому розв'язуємо точно:
 * беремо потрібний видимий кут (край сторінки + поле) у площині сторінок і шукаємо точку, де промінь від камери
 * через цей кут перетинає площину картонки. Усе в локальних координатах книги: сторінки в z = 0, картонка в z = −depth,
 * камера в точці `cam` (z > 0).
 */

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

/**
 * Висота поверхні столу під книгою. Книжка лежить на столі, тож стіл їде разом з нею (`bookY + offset`), але ніколи не
 * вище за найнижчу точку палітурок плюс `touch`. Палітурка перераховується за камерою (див. `coverRect`), тому під час
 * відкривання, коли книжка піднімається, вона лежить нижче, ніж у спокої; якби стіл і книжка рухались незалежно, поверхня
 * столу на частку секунди зрізала б нижню облямівку палітурки з боку товстого блоку (на екрані — тонша облямівка й
 * сходинка біля корінця). `lowestCoverY` без палітурок — Infinity: стіл просто їде за книжкою.
 */
export function deskTopY(bookY: number, offset: number, lowestCoverY: number, touch: number): number {
  return Math.min(bookY + offset, lowestCoverY + touch);
}

export interface CoverRect {
  /** Ширина картонки (уздовж x) */
  width: number;
  /** Висота картонки (уздовж y) */
  height: number;
  centerX: number;
  centerY: number;
}

/**
 * @param side     'left' — ліва сторінка (x < 0), 'right' — права
 * @param pageW    ширина однієї сторінки
 * @param pageH    висота сторінки
 * @param depth    глибина картонки за площиною сторінок
 * @param cam      камера в локальних координатах книги
 * @param rim      бажане видиме поле палітурки навколо сторінок (у площині сторінок)
 * @param overlap  наскільки картонка заходить за корінець (у площині сторінок)
 */
export function coverRect(
  side: 'left' | 'right',
  pageW: number,
  pageH: number,
  depth: number,
  cam: Vec3,
  rim: number,
  overlap = 0.02
): CoverRect {
  // Промінь із камери через точку площини сторінок (z = 0) перетинає площину z = −depth з множником s.
  // Камера позаду сторінок (cam.z ≤ 0) не має сенсу — тоді проєкція нічого не змінює.
  const s = cam.z > 1e-6 ? (cam.z + depth) / cam.z : 1;
  const mapX = (x: number) => cam.x + (x - cam.x) * s;
  const mapY = (y: number) => cam.y + (y - cam.y) * s;

  const outer = side === 'left' ? -(pageW + rim) : pageW + rim;
  const inner = side === 'left' ? overlap : -overlap;
  const x0 = mapX(outer);
  const x1 = mapX(inner);
  const yTop = mapY(pageH / 2 + rim);
  const yBottom = mapY(-(pageH / 2 + rim));

  return {
    width: Math.abs(x1 - x0),
    height: yTop - yBottom,
    centerX: (x0 + x1) / 2,
    centerY: (yTop + yBottom) / 2,
  };
}

/**
 * Куди потрапляють краї картонки на екрані — перевірка: проєкція з камери назад у площину сторінок.
 * Повертає видимі поля (у площині сторінок): { left, right, top, bottom } відносно країв сторінок.
 */
export function visibleRims(
  rect: CoverRect,
  side: 'left' | 'right',
  pageW: number,
  pageH: number,
  depth: number,
  cam: Vec3
): { outer: number; top: number; bottom: number } {
  const t = cam.z > 1e-6 ? cam.z / (cam.z + depth) : 1; // обернене до s
  const backX = (x: number) => cam.x + (x - cam.x) * t;
  const backY = (y: number) => cam.y + (y - cam.y) * t;
  const xs = [rect.centerX - rect.width / 2, rect.centerX + rect.width / 2].map(backX);
  const outerEdge = side === 'left' ? Math.min(...xs) : Math.max(...xs);
  return {
    outer: side === 'left' ? -outerEdge - pageW : outerEdge - pageW,
    top: backY(rect.centerY + rect.height / 2) - pageH / 2,
    bottom: -backY(rect.centerY - rect.height / 2) - pageH / 2,
  };
}
