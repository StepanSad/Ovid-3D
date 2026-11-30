import { describe, expect, it } from 'vitest';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { bookThickness } from '../../src/components/shelf3d/parcelBook';

describe('book thickness for the parcel stack', () => {
  it('reads the real width of a rounded book, not the 1×1×1 box it is built from', () => {
    const geo = new RoundedBoxGeometry(0.24, 0.98, 0.7, 2, 0.022);
    expect(bookThickness(geo)).toBeCloseTo(0.24, 3);
    geo.dispose();
  });
});
