import { describe, expect, it } from 'vitest';
import type { PageHighlight } from '../../src/components/shelf3d/bookSearch';
import {
  MARK_FADE_S,
  fadeOpacity,
  hasSearchMarks,
  spreadTransition,
  withoutSearchMarks,
  type ShownSpread,
} from '../../src/components/shelf3d/pageFade';

const at = (spread: number, extra: Partial<ShownSpread> = {}): ShownSpread => ({ book: 'book', spread, toc: false, ...extra });

describe('spread transitions', () => {
  it('cross-fades a change on the same spread (eraser, note, Ctrl+Z, search)', () => {
    expect(spreadTransition(at(4), at(4), false)).toBe('crossfade');
  });

  it('does not lag behind a selection that is still being dragged', () => {
    expect(spreadTransition(at(4), at(4), true)).toBe('none');
  });

  it('reveals search marks after a jump to another spread', () => {
    expect(spreadTransition(at(4), at(18), false)).toBe('reveal');
  });

  it('shows the first spread, another book and the contents without a transition', () => {
    expect(spreadTransition(null, at(0), false)).toBe('none');
    expect(spreadTransition(at(4), at(4, { book: 'other' }), false)).toBe('none');
    expect(spreadTransition(at(4, { toc: true }), at(4), false)).toBe('none');
    expect(spreadTransition(at(4), at(4, { toc: true }), false)).toBe('none');
  });
});

describe('fade curve', () => {
  it('starts covered, ends gone and eases at both ends', () => {
    expect(fadeOpacity(0)).toBe(1);
    expect(fadeOpacity(1)).toBe(0);
    expect(fadeOpacity(0.5)).toBeCloseTo(0.5);
    // м'який початок: за першу десяту часу стара сторінка майже не тане
    expect(fadeOpacity(0.1)).toBeGreaterThan(0.95);
    expect(fadeOpacity(0.9)).toBeLessThan(0.05);
  });

  it('clamps outside the transition and only ever decreases', () => {
    expect(fadeOpacity(-1)).toBe(1);
    expect(fadeOpacity(3)).toBe(0);
    let prev = 1;
    for (let t = 0; t <= 1.0001; t += 0.05) {
      const o = fadeOpacity(t);
      expect(o).toBeLessThanOrEqual(prev);
      prev = o;
    }
  });

  it('is short enough not to slow reading down', () => {
    expect(MARK_FADE_S).toBeGreaterThan(0.1);
    expect(MARK_FADE_S).toBeLessThanOrEqual(0.4);
  });
});

describe('search marks', () => {
  const mark = (kind?: PageHighlight['kind']): PageHighlight => ({ area: 'body', block: 0, line: 0, from: 0, to: 4, kind });

  it('tells search hits (no kind) from the reader’s own marks', () => {
    expect(hasSearchMarks(undefined)).toBe(false);
    expect(hasSearchMarks([mark('highlight'), mark('note')])).toBe(false);
    expect(hasSearchMarks([mark('highlight'), mark()])).toBe(true);
  });

  it('keeps the reader’s marks and drops search hits for the reveal’s starting page', () => {
    const own = [mark('highlight'), mark('underline'), mark('select')];
    const kept = withoutSearchMarks([mark(), ...own, mark()]);
    expect(kept).toEqual(own);
    expect(withoutSearchMarks(undefined)).toBeUndefined();
  });
});
