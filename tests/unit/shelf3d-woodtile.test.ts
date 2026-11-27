import { describe, expect, it } from 'vitest';
import { periodicWavelength, wrapOffsets } from '../../src/components/shelf3d/woodTexture';

describe('periodicWavelength', () => {
  it('always fits a whole number of cycles into the tile, so the wave matches at both edges', () => {
    for (const wanted of [90, 133, 200.5, 349.9, 4000]) {
      const wl = periodicWavelength(1024, wanted);
      const cycles = 1024 / wl;
      expect(Math.abs(cycles - Math.round(cycles))).toBeLessThan(1e-9);
      expect(Math.round(cycles)).toBeGreaterThanOrEqual(1);
    }
  });

  it('stays close to the wanted wavelength', () => {
    expect(periodicWavelength(1024, 256)).toBeCloseTo(256, 5);
    expect(Math.abs(periodicWavelength(1024, 300) - 300)).toBeLessThan(60);
  });

  it('a sine with that wavelength is identical at x = 0 and x = width (no seam)', () => {
    const width = 1024;
    for (const wanted of [97, 211, 333]) {
      const wl = periodicWavelength(width, wanted);
      const phase = 1.234;
      const left = Math.sin((0 / wl) * Math.PI * 2 + phase);
      const right = Math.sin((width / wl) * Math.PI * 2 + phase);
      expect(right).toBeCloseTo(left, 9);
    }
  });
});

describe('wrapOffsets', () => {
  it('a shape fully inside the tile is drawn once', () => {
    expect(wrapOffsets(500, 100, 1024)).toEqual([0]);
  });

  it('a shape crossing the left edge is repeated on the right, and vice versa', () => {
    expect(wrapOffsets(50, 120, 1024)).toEqual([0, 1024]);
    expect(wrapOffsets(1000, 120, 1024)).toEqual([0, -1024]);
  });

  it('a shape wider than the tile touches both edges', () => {
    expect(wrapOffsets(512, 600, 1024)).toEqual([0, 1024, -1024]);
  });

  it('the repeated copy lands exactly where the missing part should be', () => {
    // центр 50, радіус 120: ліва частина (−70…0) має з'явитись на 954…1024, тобто центр копії = 50 + 1024 = 1074
    const [, shift] = wrapOffsets(50, 120, 1024);
    expect(50 + shift - 120).toBeCloseTo(954, 9);
  });
});
