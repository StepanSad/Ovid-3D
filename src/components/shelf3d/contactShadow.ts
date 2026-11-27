import * as THREE from 'three';

/** Наскільки темна контактна тінь під книжкою на полиці (0..1) */
export const CONTACT_SHADOW_OPACITY = 0.85;

let texture: THREE.CanvasTexture | null = null;

/**
 * М'яка радіальна пляма (темна посередині, прозора по краях): одна на всі книжки й на стіл читання.
 * Прожектор стоїть попереду, тож його тінь від книжки падає назад, за неї саму, і з камери майже не видна;
 * така пляма «садить» предмет на поверхню.
 */
export function getContactShadowTexture(): THREE.CanvasTexture {
  if (texture) return texture;
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(64, 64, 6, 64, 64, 64);
  g.addColorStop(0, 'rgba(0,0,0,1)');
  g.addColorStop(0.45, 'rgba(0,0,0,0.55)');
  g.addColorStop(0.8, 'rgba(0,0,0,0.12)');
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  texture = new THREE.CanvasTexture(c);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}
