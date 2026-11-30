import { describe, expect, it } from 'vitest';
import {
  BOOKMARK_COLORS,
  bookmarkOnSpread,
  pageAnchor,
  relocateBookmarks,
  tabPlacement,
  toggleBookmark,
} from '../../src/components/shelf3d/bookmarks';
import type { RenderBookPage } from '../../src/components/shelf3d/useBookPages';

const textPage = (text: string): RenderBookPage => ({ items: [{ type: 'text', lines: [text], endsParagraph: true }] });
const blank: RenderBookPage = { items: [] };

describe('pageAnchor', () => {
  it('takes the start of the page text, folded, and is empty for a page without text', () => {
    expect(pageAnchor(textPage('Його ПАМ’ЯТЬ жила'))).toBe("його пам'ять жила");
    expect(pageAnchor(blank)).toBe('');
    expect(pageAnchor(textPage('x'.repeat(200)))).toHaveLength(64);
  });
});

describe('toggleBookmark', () => {
  const pages = [textPage('Перша'), textPage('Друга'), blank, textPage('Четверта'), textPage('П’ята')];

  it('adds a bookmark on the spread and removes it again', () => {
    const one = toggleBookmark([], 0, pages, 1000);
    expect(one).toHaveLength(1);
    expect(one[0]).toMatchObject({ page: 0, anchor: 'перша', color: BOOKMARK_COLORS[0] });
    expect(bookmarkOnSpread(one, 0)).toBe(one[0]);
    expect(toggleBookmark(one, 0, pages, 2000)).toEqual([]);
  });

  it('anchors to the right page when the left one has no text', () => {
    const [b] = toggleBookmark([], 2, pages, 1000);
    expect(b).toMatchObject({ page: 3, anchor: 'четверта' });
    expect(bookmarkOnSpread([b], 2)).toBe(b);
  });

  it('keeps the list in page order and picks the least used colour', () => {
    let list = toggleBookmark([], 4, pages, 1);
    list = toggleBookmark(list, 0, pages, 2);
    expect(list.map((b) => b.page)).toEqual([0, 4]);
    expect(new Set(list.map((b) => b.color)).size).toBe(2);
  });
});

describe('relocateBookmarks', () => {
  it('finds a bookmark again after the pages moved, by the start of its text', () => {
    const before = [textPage('Вступ'), textPage('Розділ про море'), textPage('Кінець')];
    const [b] = toggleBookmark([], 1, before, 1);
    const after = [textPage('Вступ'), blank, textPage('Розділ про море'), textPage('Кінець')];
    const res = relocateBookmarks([b], after);
    expect(res.changed).toBe(true);
    expect(res.bookmarks[0].page).toBe(2);
  });

  it('finds it inside a page when the page break moved', () => {
    const before = [textPage('Вступ'), textPage('Розділ про море і вітер'), textPage('Кінець')];
    const [b] = toggleBookmark([], 1, before, 1);
    const after = [{ items: [{ type: 'text' as const, lines: ['Вступ.', 'Розділ про море і вітер'], endsParagraph: true }] }, textPage('Кінець')];
    expect(relocateBookmarks([b], after).bookmarks[0].page).toBe(0);
  });

  it('leaves bookmarks alone when nothing moved', () => {
    const pages = [textPage('Один'), textPage('Два')];
    const list = toggleBookmark([], 0, pages, 1);
    const res = relocateBookmarks(list, pages);
    expect(res.changed).toBe(false);
    expect(res.bookmarks).toBe(list);
  });
});

describe('tabPlacement', () => {
  it('puts bookmarks ahead on the right, read ones on the left, the current spread on top of the right block', () => {
    expect(tabPlacement(10, 10, 100)).toEqual({ side: 'right', depth: 0 });
    expect(tabPlacement(11, 10, 100)).toEqual({ side: 'right', depth: 0 });
    expect(tabPlacement(99, 10, 100).depth).toBeCloseTo(1, 1);
    expect(tabPlacement(9, 10, 100)).toEqual({ side: 'left', depth: 0 });
    expect(tabPlacement(0, 10, 100).side).toBe('left');
    expect(tabPlacement(0, 10, 100).depth).toBeCloseTo(0.9, 5);
  });
});
