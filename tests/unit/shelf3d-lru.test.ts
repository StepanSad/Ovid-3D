import { describe, expect, it } from 'vitest';
import { lruGet, lruSet } from '../../src/components/shelf3d/lru';

describe('lru cache on a Map', () => {
  it('keeps at most max entries, dropping the least recently used', () => {
    const m = new Map<string, number>();
    lruSet(m, 'a', 1, 2);
    lruSet(m, 'b', 2, 2);
    expect(lruGet(m, 'a')).toBe(1); // «a» тепер свіжіша за «b»
    lruSet(m, 'c', 3, 2);
    expect([...m.keys()]).toEqual(['a', 'c']);
    expect(lruGet(m, 'b')).toBeUndefined();
  });

  it('re-setting a key moves it to the end instead of growing', () => {
    const m = new Map<string, number>();
    lruSet(m, 'a', 1, 3);
    lruSet(m, 'b', 2, 3);
    lruSet(m, 'a', 10, 3);
    expect([...m.entries()]).toEqual([
      ['b', 2],
      ['a', 10],
    ]);
  });
});
