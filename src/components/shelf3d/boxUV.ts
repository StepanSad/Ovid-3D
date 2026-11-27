import * as THREE from 'three';

/**
 * Паралелепіпед із UV у світових одиницях.
 *
 * Звичайний BoxGeometry розтягує текстуру на всю грань: дошка завдовжки кілька одиниць і завтовшки 0,09 отримує
 * 1024×512 пікселів на всю довжину, а по товщині — ті ж 512 пікселів на 0,09. Текстура дерева виходить
 * «розмазаною» довгими пасмами (особливо на високих стійках). Тут одна плитка текстури займає
 * `tileLen × tileHeight` одиниць, а напрямок волокон задається окремо: уздовж довжини дошки або вздовж висоти стійки.
 *
 * Порядок граней BoxGeometry (по 4 вершини, сегменти 1×1×1): +x, −x, +y, −y, +z, −z.
 * Осі UV кожної грані: ±x: u→z, v→y; ±y: u→x, v→z; ±z: u→x, v→y.
 */
export function makeBoxWorldUV(
  w: number,
  h: number,
  d: number,
  options: { /** волокна йдуть угору (стійки, перегородки), а не вздовж x */ vertical?: boolean; tileLen?: number; tileHeight?: number } = {}
): THREE.BoxGeometry {
  const { vertical = false, tileLen = 2.4, tileHeight = 1.2 } = options;
  const geo = new THREE.BoxGeometry(w, h, d);
  const uv = geo.getAttribute('uv') as THREE.BufferAttribute;

  // розміри осей u та v кожної грані
  const faces: [number, number][] = [
    [d, h],
    [d, h],
    [w, d],
    [w, d],
    [w, h],
    [w, h],
  ];

  faces.forEach(([faceU, faceV], face) => {
    const topOrBottom = face === 2 || face === 3;
    for (let i = 0; i < 4; i++) {
      const idx = face * 4 + i;
      const u = uv.getX(idx);
      const v = uv.getY(idx);
      if (vertical && !topOrBottom) {
        // u (вздовж довжини волокон) ← висота; v (поперек) ← ширина грані
        uv.setXY(idx, (v * faceV) / tileLen, (u * faceU) / tileHeight);
      } else {
        uv.setXY(idx, (u * faceU) / tileLen, (v * faceV) / tileHeight);
      }
    }
  });
  uv.needsUpdate = true;
  return geo;
}
