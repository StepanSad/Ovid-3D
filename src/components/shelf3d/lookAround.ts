/**
 * Огляд книжки на столі: поки тримають клавішу огляду (чи після натискання — у режимі «перемикати», чи після кліку
 * колесом) камера йде за мишею — пливе над книжкою: видно кутки сторінок, зріз і язички закладок. Відпустили чи
 * вимкнули — плавно повертається на звичне місце. Типово книжка лише зсувається по x і y; поворот камери (як голова
 * над столом) вмикається в налаштуваннях — декому від нього крутиться в голові. Без DOM — щоб тестувати.
 */

const clamp1 = (v: number) => Math.min(1, Math.max(-1, v));

/**
 * Наскільки далеко від середини камера може відплисти (світові одиниці) за наближення zoom: 0 — видно всю книжку,
 * 1 — найближче (тоді й запас більший, щоб дотягтися до кутків розвороту)
 */
export function lookRange(zoom: number): { x: number; y: number } {
  const z = Math.min(1, Math.max(0, zoom));
  return { x: 0.45 + 0.4 * z, y: 0.3 + 0.3 * z };
}

/**
 * З поворотом — частка зсуву камери, на яку зсувається й точка, куди вона дивиться. Менше за 1 — камера трохи
 * повертається до середини книжки, і книжку видно збоку (зріз сторінок). Без повороту точка йде разом із камерою.
 */
export const LOOK_TARGET_SHARE = 0.55;

/**
 * Зсув камери й точки погляду, коли вказівник у (px, py) — частки екрана від −1 до 1, як pointer у three.js.
 * rotate — камера ще й повертається; без нього книжка просто зсувається по x і y.
 */
export function lookOffset(
  px: number,
  py: number,
  zoom: number,
  rotate: boolean
): { camX: number; camY: number; targetX: number; targetY: number } {
  const r = lookRange(zoom);
  const camX = clamp1(px) * r.x;
  const camY = clamp1(py) * r.y;
  const share = rotate ? LOOK_TARGET_SHARE : 1;
  return { camX, camY, targetX: camX * share, targetY: camY * share };
}

/** Крок плавного наближення до мети за кадр: rate — швидкість (1/с); довгий кадр не перестрибує мету */
export function approach(current: number, target: number, delta: number, rate: number): number {
  return current + (target - current) * (1 - Math.exp(-Math.min(Math.max(delta, 0), 0.1) * rate));
}
