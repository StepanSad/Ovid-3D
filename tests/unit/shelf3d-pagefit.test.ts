import { describe, expect, it, vi } from 'vitest';

vi.mock('epubjs', () => ({ default: () => ({}) }));
vi.mock('../../src/db', () => ({ db: {} }));

import { PAGE_FRAME, PageBuilder } from '../../src/components/shelf3d/useBookPages';

// Моноширинна «міра»: 24px-шрифт ≈ 12px на символ, заголовок (31px) ≈ 16px
const measure = (font: string, s: string) => s.length * (font.includes('31px') ? 16 : 12);

const PARA =
  'Щоранку я прокидаюся з чорнильними плямами на руках. Інколи сплю долілиць за робочим столом, обличчям між безладно розкиданих паперових аркушів і сувоїв. Мій хлопець, увійшовши з тацею, може набратися відваги й докірнути мені, що попереднього вечора я не вклався до ліжка. Та часом гляне на моє обличчя і промовчить.';

/** Висота, яку займають елементи сторінки при малюванні (дзеркалить drawTextItem). */
function pageHeight(items: any[]): number {
  let y = 0;
  for (const it of items) {
    if (it.type === 'text') {
      const lh = it.isHeading ? PAGE_FRAME.lineHeightHeading : PAGE_FRAME.lineHeightNormal;
      y += (it.spaceBefore ?? 0) + it.lines.length * lh + (it.spaceAfter ?? (it.isHeading ? PAGE_FRAME.headingSpaceAfter : PAGE_FRAME.paragraphGap));
    } else {
      y += (it.h ?? 0) + 14;
    }
  }
  return y;
}

describe('spread pictures', () => {
  const img = { type: 'image' as const, dataUrl: 'data:x', w: 1700, h: 1250, isFullPage: true, fullBleed: true };

  it('starts on a left page: no blank page when the previous pages already end on a spread', () => {
    const b = new PageBuilder(measure);
    b.addText('Текст на першій сторінці.', 'P');
    b.flush(); // сторінка 0 (ліва)
    b.addText('Текст на другій сторінці.', 'P');
    b.flush(); // сторінка 1 (права)
    b.pushSpread(img);
    expect(b.pages).toHaveLength(4);
    expect(b.pages[2].items[0].spread).toBe('left');
    expect(b.pages[3].items[0].spread).toBe('right');
  });

  it('inserts one blank page when the picture would otherwise start on a right page', () => {
    const b = new PageBuilder(measure);
    b.addText('Текст на першій сторінці.', 'P');
    b.flush(); // сторінка 0 (ліва)
    b.pushSpread(img);
    expect(b.pages).toHaveLength(4);
    expect(b.pages[1].items).toHaveLength(0); // порожня права сторінка
    expect(b.pages[2].items[0].spread).toBe('left'); // індекс 2 — парний, тобто ліва сторінка
    expect(b.pages[3].items[0].spread).toBe('right');
    expect(b.pages[2].items[0].w).toBe(1700);
  });

  it('flushes pending text before the spread and keeps following text after it', () => {
    const b = new PageBuilder(measure);
    b.addText('Абзац перед картинкою.', 'P');
    b.pushSpread(img);
    b.addText('Абзац після картинки.', 'P');
    b.flush();
    expect(b.pages[0].items[0].type).toBe('text');
    const spreadIdx = b.pages.findIndex((p) => p.items[0]?.spread === 'left');
    expect(spreadIdx % 2).toBe(0);
    expect(b.pages[spreadIdx + 2].items[0].type).toBe('text');
  });
});

describe('title pages (recto with a blank back)', () => {
  const title = (n: number) => ({ type: 'image' as const, dataUrl: `data:${n}`, w: 760, h: 1148, isFullPage: true });
  const isBlank = (p: { items: unknown[] }) => p.items.length === 0;

  it('after one left page the title sits on the right page, its back is blank, the next title follows', () => {
    const b = new PageBuilder(measure);
    b.addText('Анотація.', 'P');
    b.flush(); // індекс 0 — ліва сторінка
    b.pushRectoPage(title(1)); // індекс 1 — права
    b.pushRectoPage(title(2)); // індекс 3 — права, між ними чистий зворот (2)
    expect(b.pages).toHaveLength(5);
    expect(b.pages[1].items[0].dataUrl).toBe('data:1');
    expect(isBlank(b.pages[2])).toBe(true);
    expect(b.pages[3].items[0].dataUrl).toBe('data:2');
    expect(isBlank(b.pages[4])).toBe(true);
    // обидва титули на правих (непарних) індексах
    expect([1, 3].every((i) => i % 2 === 1)).toBe(true);
  });

  it('a title that would land on a left page gets a blank page before it', () => {
    const b = new PageBuilder(measure);
    b.addText('Один.', 'P');
    b.flush(); // 0
    b.addText('Два.', 'P');
    b.flush(); // 1
    b.pushRectoPage(title(1)); // наступний індекс 2 — ліва, тож спершу порожня
    expect(b.pages).toHaveLength(5);
    expect(isBlank(b.pages[2])).toBe(true);
    expect(b.pages[3].items[0].dataUrl).toBe('data:1'); // індекс 3 — права
    expect(isBlank(b.pages[4])).toBe(true);
  });

  it('as the very first page of a book it still lands on the right (page 1)', () => {
    const b = new PageBuilder(measure);
    b.pushRectoPage(title(1));
    expect(isBlank(b.pages[0])).toBe(true);
    expect(b.pages[1].items[0].dataUrl).toBe('data:1');
  });

  it('text after the titles continues on the next right page, and a spread then starts on a left page', () => {
    const b = new PageBuilder(measure);
    b.addText('Анотація.', 'P');
    b.flush();
    b.pushRectoPage(title(1));
    b.pushRectoPage(title(2)); // сторінки 0..4
    b.addText('Присвята.', 'P');
    b.flush(); // індекс 5 — права
    expect(b.pages[5].items[0].type).toBe('text');
    b.pushSpread({ type: 'image', dataUrl: 'data:map', w: 1700, h: 1250, isFullPage: true, fullBleed: true });
    // довжина 6 — парна, тож мапа починається з лівої без зайвої порожньої сторінки
    expect(b.pages[6].items[0].spread).toBe('left');
    expect(b.pages[7].items[0].spread).toBe('right');
  });
});

describe('page fit', () => {
  it('never lays out more than the text frame height on a page', () => {
    const b = new PageBuilder(measure);
    for (let c = 0; c < 6; c++) {
      b.startSpine();
      b.addText(`Розділ ${c + 1}\nІсторія з давніх-давен`, 'H1');
      for (let p = 0; p < 60; p++) {
        b.addText(PARA + ' ' + 'слово '.repeat(p % 17), 'P');
        if (p % 13 === 5) b.addText('* * *', 'P');
        if (p % 19 === 7) b.addText('Підзаголовок розділу', 'H3');
      }
      b.flush();
    }
    expect(b.pages.length).toBeGreaterThan(10);
    for (const page of b.pages) {
      expect(pageHeight(page.items)).toBeLessThanOrEqual(PAGE_FRAME.height);
    }
  });
});
