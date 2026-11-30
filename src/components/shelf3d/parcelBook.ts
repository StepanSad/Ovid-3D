import * as THREE from 'three';

/**
 * Товщина книжки (вздовж x) за її геометрією. Не з geometry.parameters: RoundedBoxGeometry будується з коробки
 * 1×1×1, і в деяких версіях three його parameters лишаються { width: 1 } — тоді кожна книжка «завтовшки» з
 * коробку й стирчить над закритими клапанами. Межі вершин кажуть правду.
 */
export function bookThickness(geometry: THREE.BufferGeometry, fallback = 0.16): number {
  if (!geometry.boundingBox) geometry.computeBoundingBox();
  const box = geometry.boundingBox;
  if (!box || !Number.isFinite(box.max.x - box.min.x)) return fallback;
  const w = box.max.x - box.min.x;
  return w > 0 ? w : fallback;
}

/** Книжка, що лежить у коробці: товщина (вгору) і пів довжини (уздовж ширини коробки) й пів ширини обкладинки (уздовж глибини) */
export function bookFootprint(geometry: THREE.BufferGeometry): { thickness: number; halfLength: number; halfDepth: number } {
  if (!geometry.boundingBox) geometry.computeBoundingBox();
  const box = geometry.boundingBox;
  const len = box ? box.max.y - box.min.y : 1;
  const dep = box ? box.max.z - box.min.z : 0.7;
  return {
    thickness: bookThickness(geometry),
    halfLength: Number.isFinite(len) && len > 0 ? len / 2 : 0.5,
    halfDepth: Number.isFinite(dep) && dep > 0 ? dep / 2 : 0.35,
  };
}
