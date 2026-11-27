import { describe, expect, it } from 'vitest';
import { fitBoxToAspect, globalContentBox, padBox, percentile, unionBox } from '../../src/components/shelf3d/pdfCrop';

describe('pdf crop helpers', () => {
  it('percentile picks typical values', () => {
    expect(percentile([1, 2, 3, 4, 5], 0)).toBe(1);
    expect(percentile([1, 2, 3, 4, 5], 1)).toBe(5);
    expect(percentile([], 0.5)).toBe(0);
  });

  it('globalContentBox ignores a few full-page outliers', () => {
    const text = { x0: 0.12, y0: 0.1, x1: 0.88, y1: 0.9 };
    const boxes = [...Array(30).fill(text), { x0: 0, y0: 0, x1: 1, y1: 1 }, { x0: 0, y0: 0, x1: 1, y1: 1 }];
    expect(globalContentBox(boxes)).toEqual(text);
  });

  it('globalContentBox for few pages is their union', () => {
    const a = { x0: 0.2, y0: 0.2, x1: 0.5, y1: 0.5 };
    const b = { x0: 0.1, y0: 0.3, x1: 0.8, y1: 0.7 };
    expect(globalContentBox([a, b])).toEqual(unionBox(a, b));
    expect(globalContentBox([])).toBeNull();
  });

  it('padBox stays within the page', () => {
    expect(padBox({ x0: 0.01, y0: 0.5, x1: 0.99, y1: 0.6 }, 0.03, 0.02)).toEqual({ x0: 0, y0: 0.48, x1: 1, y1: 0.62 });
  });

  it('padBox can use a larger bottom margin than top', () => {
    const b = padBox({ x0: 0.2, y0: 0.2, x1: 0.8, y1: 0.8 }, 0.03, 0.04, 0.08);
    expect(b.y0).toBeCloseTo(0.16, 5);
    expect(b.y1).toBeCloseTo(0.88, 5);
    expect(b.x0).toBeCloseTo(0.17, 5);
    expect(b.x1).toBeCloseTo(0.83, 5);
  });

  it('fitBoxToAspect matches the sheet ratio around the content', () => {
    const pw = 600;
    const ph = 900;
    const aspect = 960 / 1400;
    const box = fitBoxToAspect({ x0: 0.2, y0: 0.2, x1: 0.8, y1: 0.8 }, pw, ph, aspect);
    const ratio = ((box.x1 - box.x0) * pw) / ((box.y1 - box.y0) * ph);
    expect(ratio).toBeCloseTo(aspect, 3);
    // вміст лишився всередині
    expect(box.x0).toBeLessThanOrEqual(0.2);
    expect(box.x1).toBeGreaterThanOrEqual(0.8);
    expect(box.y0).toBeLessThanOrEqual(0.2);
    expect(box.y1).toBeGreaterThanOrEqual(0.8);
  });

  it('fitBoxToAspect shifts instead of leaving the page', () => {
    const box = fitBoxToAspect({ x0: 0, y0: 0.1, x1: 0.3, y1: 0.9 }, 600, 900, 0.686);
    expect(box.x0).toBeGreaterThanOrEqual(0);
    expect(box.x1).toBeLessThanOrEqual(1);
    expect(box.y0).toBeGreaterThanOrEqual(0);
    expect(box.y1).toBeLessThanOrEqual(1);
  });
});
