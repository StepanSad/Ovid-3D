import { describe, expect, it } from 'vitest';
import {
  analyzeContentsPage,
  buildPageSequence,
  contentsCandidates,
  detectContentsPages,
  endsWithPageNumber,
  mergeSamePageEntries,
  pdfToBookIndex,
} from '../../src/components/shelf3d/pdfContents';

const contentsLines = [
  'ЗМІСТ',
  'Пролог. Забутий 9',
  'Розділ 1. Народження в могилі 13',
  'Розділ 2. Розлука 47',
  'Розділ 3. Ціль 68',
  'Розділ 4. Річкова дорога 90',
  'Розділ 5. Протистояння 106',
  'Розділ 6. Вогонь і скло 148',
];
const prose = [
  'Щоранку я прокидаюся з чорнильними плямами на руках.',
  'Інколи сплю долілиць за робочим столом, обличчям між',
  'безладно розкиданих паперових аркушів і сувоїв.',
  'Мій хлопець, увійшовши з тацею, може набратися відваги.',
];

describe('contents page detection', () => {
  it('recognises page-number endings', () => {
    expect(endsWithPageNumber('Розділ 3. Ціль 68')).toBe(true);
    expect(endsWithPageNumber('Пролог .......... 9')).toBe(true);
    expect(endsWithPageNumber('Пролог…9')).toBe(true);
    expect(endsWithPageNumber('Щоранку я прокидаюся.')).toBe(false);
    expect(endsWithPageNumber('148')).toBe(false);
  });

  it('analyses heading and numbered lines', () => {
    expect(analyzeContentsPage(contentsLines)).toEqual({ heading: true, numeric: 7, total: 8 });
    expect(analyzeContentsPage(prose).heading).toBe(false);
  });

  it('finds the contents page and its continuation, but not prose', () => {
    const cont = ['Розділ 7. Ферроу 170', 'Розділ 8. Трейдсфорд 193', 'Розділ 9. Убивця 216', 'Розділ 10. Ярмарок 246', 'Розділ 11. Вовчар 264', 'Розділ 12. Подзори 288', 'Розділ 13. Синє озеро 317'];
    const found = detectContentsPages([
      { n: 5, lines: prose },
      { n: 6, lines: contentsLines },
      { n: 7, lines: cont },
      { n: 8, lines: prose },
      { n: 9, lines: prose },
    ]);
    expect([...found].sort()).toEqual([6, 7]);
  });

  it('finds contents at the end of the book too', () => {
    const found = detectContentsPages([
      { n: 800, lines: prose },
      { n: 801, lines: ['Зміст', ...contentsLines.slice(1)] },
    ]);
    expect([...found]).toEqual([801]);
  });

  it('does not treat a lone heading or a numbered list in prose as contents', () => {
    expect(detectContentsPages([{ n: 3, lines: ['Зміст', 'коротка примітка'] }]).size).toBe(0);
    expect(detectContentsPages([{ n: 3, lines: contentsLines.slice(1) }]).size).toBe(0);
  });

  it('candidates cover both ends of the book', () => {
    const c = contentsCandidates(2, 100, 10);
    expect(c).toContain(2);
    expect(c).toContain(11);
    expect(c).not.toContain(12);
    expect(c).not.toContain(90);
    expect(c).toContain(91);
    expect(c).toContain(100);
  });
});

describe('mergeSamePageEntries', () => {
  it('merges «Розділ N» + title that point to the same page', () => {
    const merged = mergeSamePageEntries([
      { title: 'Пролог', depth: 0, pageIndex: 10 },
      { title: 'ЗАБУТИЙ', depth: 0, pageIndex: 10 },
      { title: 'Розділ 1', depth: 0, pageIndex: 13 },
      { title: 'НАРОДЖЕННЯ В МОГИЛІ', depth: 0, pageIndex: 13 },
      { title: 'Розділ 2', depth: 0, pageIndex: 43 },
      { title: 'Розлука', depth: 0, pageIndex: 43 },
    ]);
    // регістр назв зберігається як у PDF (власні назви на кшталт «Скілл» не псуємо)
    expect(merged.map((e) => e.title)).toEqual([
      'Пролог. ЗАБУТИЙ',
      'Розділ 1. НАРОДЖЕННЯ В МОГИЛІ',
      'Розділ 2. Розлука',
    ]);
    expect(merged.map((e) => e.pageIndex)).toEqual([10, 13, 43]);
  });

  it('keeps entries on different pages or different levels apart', () => {
    const entries = [
      { title: 'Частина 1', depth: 0, pageIndex: 5 },
      { title: 'Розділ 1', depth: 1, pageIndex: 5 },
      { title: 'Розділ 2', depth: 1, pageIndex: 9 },
    ];
    expect(mergeSamePageEntries(entries)).toEqual(entries);
  });

  it('drops entries with empty titles, does not touch the input, avoids a double dot', () => {
    const entries = [
      { title: 'Розділ 1.', depth: 0, pageIndex: 1 },
      { title: '', depth: 0, pageIndex: 1 },
      { title: 'Назва', depth: 0, pageIndex: 1 },
      { title: '   ', depth: 0, pageIndex: 4 },
    ];
    const merged = mergeSamePageEntries(entries);
    expect(merged.map((e) => e.title)).toEqual(['Розділ 1. Назва']);
    expect(entries[0].title).toBe('Розділ 1.');
    expect(entries).toHaveLength(4);
  });
});

describe('page sequence', () => {
  it('replaces the cover with a blank page', () => {
    expect(buildPageSequence(5, 1, new Set())).toEqual([null, 2, 3, 4, 5]);
  });

  it('removes contents pages; an even run keeps the spreads as they were', () => {
    const seq = buildPageSequence(8, 1, new Set([4, 5]));
    expect(seq).toEqual([null, 2, 3, 6, 7, 8]);
    // сторінка 6 раніше була на непарному місці (індекс 5) і лишилась на ньому
    expect(seq.indexOf(6) % 2).toBe(5 % 2);
  });

  it('an odd run leaves one blank page so later spreads stay aligned', () => {
    const seq = buildPageSequence(8, 1, new Set([4]));
    expect(seq).toEqual([null, 2, 3, null, 5, 6, 7, 8]);
    expect(seq.indexOf(5)).toBe(4);
  });

  it('works for contents at the end', () => {
    expect(buildPageSequence(6, 1, new Set([5, 6]))).toEqual([null, 2, 3, 4]);
    expect(buildPageSequence(5, 1, new Set([5]))).toEqual([null, 2, 3, 4, null]);
  });

  it('maps pdf pages to book indexes; removed pages point to the next real page', () => {
    const seq = buildPageSequence(8, 1, new Set([4, 5]));
    const map = pdfToBookIndex(8, seq);
    expect(map[1]).toBe(1); // сторінка 2
    expect(map[2]).toBe(2); // сторінка 3
    expect(map[3]).toBe(3); // прибрана 4 → наступна справжня (6)
    expect(map[4]).toBe(3); // прибрана 5 → теж 6
    expect(map[5]).toBe(3); // сторінка 6
    expect(map[7]).toBe(5); // сторінка 8
    expect(map[0]).toBe(1); // обкладинка → перша справжня
  });
});
