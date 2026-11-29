import { describe, expect, it } from 'vitest';
import { STYLE_ITALIC, STYLE_NOTE, wrapStyled } from '../../src/components/shelf3d/richText';
import { buildSearchIndex, foldQuery, hitHighlights, lineSearchText, searchBook } from '../../src/components/shelf3d/bookSearch';
import type { RenderBookPage } from '../../src/components/shelf3d/useBookPages';

const para = (lines: string[], endsParagraph = true): RenderBookPage['items'][number] => ({ type: 'text', lines, endsParagraph });

describe('lineSearchText', () => {
  it('drops style marks and note markers, keeping a map back to the raw line', () => {
    const line = `${wrapStyled('Пейшенс', STYLE_ITALIC)}${wrapStyled('1', STYLE_NOTE)} сказала`;
    const { text, raw } = lineSearchText(line);
    expect(text).toBe('Пейшенс сказала');
    expect(raw).toHaveLength(text.length);
    expect(line[raw[0]]).toBe('П');
    expect(line[raw[text.indexOf('с')]]).toBe('с');
  });

  it('does not double the space left by a standalone note marker', () => {
    expect(lineSearchText(`слово ${wrapStyled('2', STYLE_NOTE)} далі`).text).toBe('слово далі');
  });

  it('ignores soft hyphens and stress marks', () => {
    expect(lineSearchText('за́мок пере­клад').text).toBe('замок переклад');
  });
});

describe('searchBook', () => {
  it('finds a word broken by hyphenation and marks both halves with the hyphen', () => {
    const pages: RenderBookPage[] = [{ items: [para(['Він був учнем убив-', 'ці з дитинства.'])] }];
    const index = buildSearchIndex(pages);
    const hits = searchBook(index, 'убивці');
    expect(hits).toHaveLength(1);
    expect(hits[0].page).toBe(0);
    const marks = hitHighlights(index, hits, 0).get(0)!;
    expect(marks).toEqual([
      { area: 'body', block: 0, line: 0, from: 14, to: 19, strong: true },
      { area: 'body', block: 0, line: 1, from: 0, to: 2, strong: true },
    ]);
    expect(lineSearchText('Він був учнем убив-').text.slice(14, 19)).toBe('убив-');
  });

  it('follows a paragraph onto the next page', () => {
    const pages: RenderBookPage[] = [
      { items: [para(['Кінець сторінки, і далі'], false)] },
      { items: [para(['речення триває тут.'])] },
    ];
    const index = buildSearchIndex(pages);
    const hits = searchBook(index, 'далі речення');
    expect(hits).toHaveLength(1);
    expect(hits[0].page).toBe(0);
    const marks = hitHighlights(index, hits, null);
    expect(marks.get(0)).toEqual([{ area: 'body', block: 0, line: 0, from: 19, to: 23, strong: false }]);
    expect(marks.get(1)).toEqual([{ area: 'body', block: 0, line: 0, from: 0, to: 7, strong: false }]);
  });

  it('does not match across separate paragraphs', () => {
    const index = buildSearchIndex([{ items: [para(['Перший абзац']), para(['Другий абзац'])] }]);
    expect(searchBook(index, 'абзац другий')).toHaveLength(0);
    expect(searchBook(index, 'абзац')).toHaveLength(2);
  });

  it('ignores case, apostrophe kinds and non-breaking spaces', () => {
    const index = buildSearchIndex([{ items: [para(['Його ПАМ’ЯТЬ жила в лісі.'])] }]);
    expect(searchBook(index, "пам'ять")).toHaveLength(1);
    expect(searchBook(index, 'в лісі')).toHaveLength(1);
    expect(foldQuery('  В   ЛІСІ ')).toBe('в лісі');
  });

  it('searches footnotes too, after the body text of the same page', () => {
    const pages: RenderBookPage[] = [
      { items: [para(['Слово тут.'])], notes: [{ lines: ['1 Слово в примітці.'] }] },
      { items: [para(['І ще слово.'])] },
    ];
    const hits = searchBook(buildSearchIndex(pages), 'слово');
    expect(hits.map((h) => h.page)).toEqual([0, 0, 1]);
    expect(hits[1].snippet.before).toBe('1 ');
  });

  it('needs at least two characters', () => {
    const index = buildSearchIndex([{ items: [para(['а б в'])] }]);
    expect(searchBook(index, 'а')).toEqual([]);
    expect(searchBook(index, ' ')).toEqual([]);
  });

  it('cuts the snippet at word boundaries inside the paragraph', () => {
    const long =
      'Довгий абзац про те, як учень ішов дорогою через ліс і думав про свого вчителя, що чекав на нього в замку ' +
      'над морем, де вітер ніколи не стихав і чайки кричали до самого ранку.';
    const index = buildSearchIndex([{ items: [para([long])] }]);
    const [hit] = searchBook(index, 'думав');
    expect(hit.snippet.match).toBe('думав');
    expect(hit.snippet.before.startsWith('…')).toBe(true);
    expect(hit.snippet.after.endsWith('…')).toBe(true);
    expect(hit.snippet.before).toMatch(/ліс і $/);
  });
});
