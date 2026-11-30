import type * as THREE from 'three';

/**
 * Нове полотно для текстури. three.js (WebGL2) виділяє місце під текстуру на GPU один раз — за розміром першого
 * завантаженого полотна; полотно іншого розміру туди вже не ляже («GL_INVALID_VALUE … Offset overflows texture
 * dimensions»), і на екрані лишиться старе зображення (або порожнеча). Розмір сторінок залежить від висоти вікна
 * (getRenderScale), тож тоді текстуру на GPU звільняємо — наступний кадр створить її наново потрібного розміру.
 */
export function assignTexture(tex: THREE.Texture, canvas: HTMLCanvasElement): void {
  const prev = tex.image as HTMLCanvasElement | undefined;
  if (prev === canvas) return;
  if (prev && (prev.width !== canvas.width || prev.height !== canvas.height)) tex.dispose();
  tex.image = canvas;
  tex.needsUpdate = true;
}
