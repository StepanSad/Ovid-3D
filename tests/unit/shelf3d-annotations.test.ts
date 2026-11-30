import { describe, expect, it } from 'vitest';
import { buildSearchIndex } from '../../src/components/shelf3d/bookSearch';
import type { RenderBookPage } from '../../src/components/shelf3d/useBookPages';
import {
  annotationMarks,
  inkByPage,
  inkNear,
  isPlaced,
  makeInkAnnotation,
  makeTextAnnotation,
  mergeMarks,
  offsetAt,
  relocateAnnotations,
  selectionBetween,
  simplifyStroke,
  textAnnotationsAt,
  trimRange,
  type Annotation,
  type TextPos,
} from '../../src/components/shelf3d/annotations';

/** Сторінка з одним абзацом, рядки якого — як у верстці */
const page = (...lines: string[]): RenderBookPage => ({ items: [{ type: 'text', lines, indentFirst: true, endsParagraph: true }] });
const at = (p: number, line: number, char: number): TextPos => ({ page: p, area: 'body', block: 0, line, char });

const pages = [page('Фітц сидів біля вогню і дивився, як Пей-', 'шенс шиє.'), page('Ранком прийшов Чівелрі.')];
const index = buildSearchIndex(pages);

describe('selecting text', () => {
  it('selects letter by letter, in either direction, without spaces at the edges', () => {
    const text = 'Фітц сидів біля вогню';
    expect(trimRange(text, 6, 8)).toEqual({ start: 6, end: 8 }); // «ид» — посеред слова
    expect(trimRange(text, 11, 4)).toEqual({ start: 5, end: 10 }); // назад; пробіли з країв відкинуто
    expect(trimRange(text, 2, 2)).toEqual({ start: 2, end: 2 }); // клік без руху — нічого
  });

  it('maps points in lines to the book text, across a hyphenated line break and the spread', () => {
    // від «л» у «біля» до «ше» у перенесеному «Пей-шенс» на наступному рядку — рівно ці букви
    const r = selectionBetween(index, at(0, 0, 13), at(0, 1, 2))!;
    expect(index.text.slice(r.start, r.end)).toBe('ля вогню і дивився, як Пейше');
    // назад (справа наліво) — те саме
    expect(selectionBetween(index, at(0, 1, 2), at(0, 0, 13))).toEqual(r);
    // клік без руху нічого не виділяє
    expect(selectionBetween(index, at(0, 0, 13), at(0, 0, 13))).toBeNull();
    // з однієї сторінки на іншу
    const across = selectionBetween(index, at(0, 1, 6), at(1, 0, 3))!;
    expect(index.text.slice(across.start, across.end)).toBe('иє.\nРан'); // два абзаци
    expect(offsetAt(index, { ...at(0, 0, 0), block: 5 })).toBeNull();
  });
});

describe('text annotations', () => {
  // «біля … Пейшенс»: через перенесене слово на наступний рядок
  const r = { start: index.text.indexOf('біля'), end: index.text.indexOf('Пейшенс') + 'Пейшенс'.length };
  const marker = makeTextAnnotation(index, 'book', 'highlight', '#ffd54a', r.start, r.end, 100);

  it('remembers its page and its text, and is drawn line by line in its colour', () => {
    expect(marker).toMatchObject({ bookUuid: 'book', kind: 'highlight', page: 0, quote: 'біля вогню і дивився, як пейшенс' });
    expect(isPlaced(index, marker)).toBe(true);
    const marks = annotationMarks(index, [marker]).get(0)!;
    expect(marks).toHaveLength(2);
    expect(marks[0]).toMatchObject({ line: 0, from: 11, kind: 'highlight', color: '#ffd54a' });
    // перенесене слово: маркер іде й по дефісу в кінці рядка
    expect(marks[0].to).toBe(index.pieces[0].length + 1);
    expect(marks[1]).toMatchObject({ line: 1, from: 0, to: 4 });
  });

  it('finds its text again after the pages moved', () => {
    const relaid = [page('Передмова видавця.'), ...pages];
    const newIndex = buildSearchIndex(relaid);
    const ink = makeInkAnnotation('book', pages, 1, '#2a5db0', 3, [0.1, 0.2, 0.3, 0.4], 200);
    const { annotations, changed } = relocateAnnotations(newIndex, relaid, [marker, ink]);
    const moved = annotations[0] as typeof marker;
    expect(newIndex.folded.slice(moved.start, moved.end)).toBe(marker.quote);
    expect(moved.page).toBe(1);
    expect(annotations[1]).toMatchObject({ page: 2 });
    expect(changed).toHaveLength(2);
    // нічого не зсунулося — нічого не змінено
    expect(relocateAnnotations(index, pages, [marker, ink]).changed).toEqual([]);
  });

  it('is found by the eraser under a word', () => {
    const list: Annotation[] = [marker];
    expect(textAnnotationsAt(list, r.start + 2)).toEqual([marker]);
    expect(textAnnotationsAt(list, r.end)).toEqual([]);
  });
});

describe('pen strokes', () => {
  it('drops points that stay in place, keeps them on the page and makes a dot visible', () => {
    expect(simplifyStroke([0.1, 0.1, 0.1003, 0.1001, 0.2, 0.2, 1.4, -0.2], 960, 1400)).toEqual([0.1, 0.1, 0.2, 0.2, 1, 0]);
    const dot = simplifyStroke([0.5, 0.5], 960, 1400);
    expect(dot).toHaveLength(4);
    expect(dot[2]).toBeGreaterThan(0.5);
  });

  it('are grouped by page and found by the eraser near the line', () => {
    const stroke = makeInkAnnotation('book', pages, 1, '#2a5db0', 3, [0.1, 0.5, 0.9, 0.5], 1);
    expect(stroke.anchor).toBe('ранком прийшов чівелрі.');
    expect(inkByPage([stroke]).get(1)).toEqual([{ id: stroke.id, color: '#2a5db0', width: 3, points: [0.1, 0.5, 0.9, 0.5] }]);
    // посередині лінії, на 5 пікселів нижче — влучили; на 40 — ні; на іншій сторінці — ні
    expect(inkNear([stroke], 1, 0.5, 0.5 + 5 / 1400, 10, 960, 1400)).toEqual([stroke]);
    expect(inkNear([stroke], 1, 0.5, 0.5 + 40 / 1400, 10, 960, 1400)).toEqual([]);
    expect(inkNear([stroke], 0, 0.5, 0.5, 10, 960, 1400)).toEqual([]);
  });
});

describe('mergeMarks', () => {
  it('joins the marks of several sources page by page, in order', () => {
    const a = new Map([[0, [{ area: 'body' as const, block: 0, line: 0, from: 0, to: 1 }]]]);
    const b = new Map([
      [0, [{ area: 'body' as const, block: 0, line: 1, from: 0, to: 1 }]],
      [3, [{ area: 'body' as const, block: 0, line: 0, from: 2, to: 4 }]],
    ]);
    expect(mergeMarks(null, undefined)).toBeNull();
    expect(mergeMarks(a, null)).toBe(a);
    const m = mergeMarks(a, b)!;
    expect(m.get(0)!.map((x) => x.line)).toEqual([0, 1]);
    expect(m.get(3)).toHaveLength(1);
  });
});
