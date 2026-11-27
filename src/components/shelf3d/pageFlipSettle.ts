/**
 * Кінець перегортання сторінки: аркуш має «лягти» на сусідню сторінку рівно.
 *
 * Згин аркуша (див. PageCurlShader) — це складка по серединному перпендикуляру між початковим кутом C і кутом P, який
 * несе курсор, плюс скруток радіуса R навколо складки. Коли P стоїть на `leafWidth + π·R` за корінцем (так було раніше),
 * складка лежить за корінцем на π·R/2, а край аркуша біля корінця потрапляє в точку −R·(π/2 − 1) ≈ −0.57·R: між ним
 * і корінцем лишається щілина 0.017 (≈ 9 пікселів на екрані), крізь яку видно стару сторінку. Поки анімація біжить, цього
 * не помітно (останній кадр одразу замінюється статичним розворотом), але якщо тримати сторінку натиснутою до кінця,
 * щілина стоїть на екрані: смужка з уривками малюнка чи тексту.
 *
 * Тому наприкінці шляху скруток зменшується до майже нуля, а кут P переходить у положення «лежить»: складка біля
 * корінця, паралельна йому. Файл без залежностей від three — щоб його можна було тестувати.
 */

/** Радіус скрутку в середині перегортання */
export const CURL_R0 = 0.03;
/**
 * Радіус скрутку, коли аркуш уже лежить. Щілина між краєм аркуша й корінцем дорівнює ≈ 0.57·R, тож R = 0.0001 дає
 * 0.00006 (соті частки пікселя): навіть на чорнилі карти під щілиною не лишається видимої рисочки.
 */
export const CURL_R_END = 0.0001;
/** Частка шляху, з якої аркуш починає «лягати», і де вже лежить */
export const SETTLE_FROM = 0.8;
export const SETTLE_TO = 0.96;

export function smoothstep(x: number, min: number, max: number): number {
  if (x <= min) return 0;
  if (x >= max) return 1;
  const t = (x - min) / (max - min);
  return t * t * (3 - 2 * t);
}

/** Лінійна інтерполяція, точна на кінцях (t = 0 дає a, t = 1 дає b) */
export function lerp(a: number, b: number, t: number): number {
  return (1 - t) * a + t * b;
}

/** Наскільки аркуш «ліг» при цій частці шляху (0…1): 0 — згин за курсором, 1 — рівно на сусідній сторінці */
export function settleAt(progress: number): number {
  return smoothstep(progress, SETTLE_FROM, SETTLE_TO);
}

/** Радіус скрутку при цьому ступені «лягання» */
export function curlRadiusAt(settle: number): number {
  return lerp(CURL_R0, CURL_R_END, settle);
}

/** На скільки за корінець (модуль x) має стати кут P, щоб складка скрутку радіуса `roll` лежала біля корінця */
export function restReach(leafWidth: number, roll: number): number {
  return leafWidth + Math.PI * roll;
}

/**
 * Кут P і радіус скрутку для частки шляху `p` (анімація після відпускання сторінки чи натискання клавіші).
 * До SETTLE_FROM кут ішов лінійно від C до кінцевого положення, як і раніше; далі він плавно переходить у положення
 * «лежить» (складка біля корінця, скруток майже нульовий), тож останні кадри аркуш уже збігається зі статичною сторінкою.
 */
export function animatedCorner(
  p: number,
  direction: 'next' | 'prev',
  cx: number,
  leafWidth: number
): { px: number; roll: number; settle: number } {
  const settle = settleAt(p);
  const roll = curlRadiusAt(settle);
  const restPx = (direction === 'next' ? -1 : 1) * restReach(leafWidth, roll);
  return { px: lerp(lerp(cx, restPx, p), restPx, settle), roll, settle };
}

/**
 * Куди шейдер переносить точку аркуша з абсцисою x, коли складка вертикальна (кут P на висоті кута C).
 * Дзеркалить applyBisectorPageCurl: cx — абсциса кута C, px — абсциса P, radius — радіус скрутку.
 * Для перегортання вперед cx > px, назад — cx < px.
 */
export function foldedX(x: number, cx: number, px: number, radius: number): number {
  const mid = (cx + px) / 2;
  const dir = Math.sign(cx - px) || 1;
  const d = (x - mid) * dir;
  if (d <= 0) return x;
  const arc = Math.PI * radius;
  const curled = d <= arc ? radius * Math.sin(d / radius) : -(d - arc);
  return x - d * dir + curled * dir;
}
