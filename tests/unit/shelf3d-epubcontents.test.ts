import { describe, expect, it } from 'vitest';
import {
  contentBounds,
  isContentsDocument,
  isCoverDocument,
  isInternalHref,
  isPageLike,
  localizeStandardHeading,
  mergeSamePageToc,
  planEpubImage,
  planTrimmedImage,
} from '../../src/components/shelf3d/epubContents';
import { isContentsHeading } from '../../src/components/shelf3d/pdfContents';

const stats = (over: Partial<Parameters<typeof isContentsDocument>[0]> = {}) => ({
  headings: [],
  internalLinkCount: 0,
  linkTextLength: 0,
  totalTextLength: 1000,
  isNavDocument: false,
  ...over,
});

describe('isContentsHeading', () => {
  it('knows contents headings in several languages', () => {
    for (const h of ['Зміст', 'ЗМІСТ', 'Contents', 'Table of Contents', 'Оглавление', 'Содержание', ' З м і с т ']) {
      expect(isContentsHeading(h)).toBe(true);
    }
    expect(isContentsHeading('Розділ 1')).toBe(false);
  });
});

describe('isContentsDocument', () => {
  it('treats an EPUB3 nav document as contents', () => {
    expect(isContentsDocument(stats({ isNavDocument: true }))).toBe(true);
  });

  it('heading + mostly links = contents', () => {
    expect(isContentsDocument(stats({ headings: ['Зміст'], internalLinkCount: 12, linkTextLength: 700 }))).toBe(true);
  });

  it('a long list of internal links without heading = contents', () => {
    expect(isContentsDocument(stats({ internalLinkCount: 30, linkTextLength: 900 }))).toBe(true);
  });

  it('chapters and short link lists are not contents', () => {
    expect(isContentsDocument(stats({ headings: ['Розділ 1'], internalLinkCount: 2, linkTextLength: 40, totalTextLength: 5000 }))).toBe(false);
    // «Також від автора»: кілька посилань і заголовок не про зміст
    expect(isContentsDocument(stats({ headings: ['Також від автора'], internalLinkCount: 6, linkTextLength: 300, totalTextLength: 320 }))).toBe(false);
    // заголовок «Зміст», але в тексті майже немає посилань
    expect(isContentsDocument(stats({ headings: ['Зміст'], internalLinkCount: 1, linkTextLength: 20, totalTextLength: 4000 }))).toBe(false);
  });
});

describe('isCoverDocument', () => {
  const base = {
    textless: true,
    imageCount: 1,
    matchesOpfCover: false,
    hasOpfCover: false,
    coverAlreadyFound: false,
    isCoverSpine: false,
  };

  it('the first textless one-image file is the cover (Calibre svg wrapper)', () => {
    expect(isCoverDocument({ ...base, isCoverSpine: true })).toBe(true);
    expect(isCoverDocument({ ...base })).toBe(true); // OPF обкладинки немає
  });

  it('the file with the OPF cover image is the cover wherever it is', () => {
    expect(isCoverDocument({ ...base, hasOpfCover: true, matchesOpfCover: true, coverAlreadyFound: true })).toBe(true);
  });

  it('with a known OPF cover, another image-only file is not the cover', () => {
    expect(isCoverDocument({ ...base, hasOpfCover: true, isCoverSpine: false })).toBe(false);
  });

  it('only one cover is skipped, and text pages or galleries are never covers', () => {
    expect(isCoverDocument({ ...base, isCoverSpine: true, coverAlreadyFound: true })).toBe(false);
    expect(isCoverDocument({ ...base, textless: false, isCoverSpine: true })).toBe(false);
    expect(isCoverDocument({ ...base, imageCount: 3, isCoverSpine: true })).toBe(false);
    expect(isCoverDocument({ ...base, imageCount: 0, isCoverSpine: true })).toBe(false);
  });
});

describe('planEpubImage', () => {
  // аркуш 960×1400, рамка тексту 760×1188
  const base = { sheetW: 960, sheetH: 1400, textW: 760, frameW: 760, frameH: 1188 };

  it('a tiny low-resolution picture (the 134×154 shield) stays small and goes inline', () => {
    expect(planEpubImage({ natW: 134, natH: 154, ...base })).toEqual({ mode: 'inline', w: 134, h: 154 });
  });

  it('tiny ornaments stay at natural size', () => {
    expect(planEpubImage({ natW: 54, natH: 57, ...base })).toEqual({ mode: 'inline', w: 54, h: 57 });
    expect(planEpubImage({ natW: 16, natH: 22, ...base }).mode).toBe('inline');
  });

  it('a title-page picture 450×680 fills the text frame (page-like portrait, as in print)', () => {
    const p = planEpubImage({ natW: 450, natH: 680, ...base });
    expect(p.mode).toBe('full');
    expect(p.w).toBe(760);
    expect(p.h).toBeLessThanOrEqual(1188);
    expect(p.w / p.h).toBeCloseTo(450 / 680, 1);
  });

  it('a small or non-page-like picture needing more than ×1.5 stays small', () => {
    expect(planEpubImage({ natW: 450, natH: 430, ...base })).toEqual({ mode: 'inline', w: 450, h: 430 }); // не портретна
    expect(planEpubImage({ natW: 300, natH: 440, ...base }).mode).toBe('inline'); // портретна, але мініатюра
    expect(planEpubImage({ natW: 350, natH: 520, ...base }).mode).toBe('inline'); // сторінкова, але потрібно ×2.17
  });

  it('a picture that needs up to ×1.5 fills the text frame, with the same margins as text', () => {
    const p = planEpubImage({ natW: 520, natH: 780, ...base });
    expect(p.mode).toBe('full');
    expect(p.w).toBeLessThanOrEqual(760);
    expect(p.h).toBeLessThanOrEqual(1188);
    expect(p.w / p.h).toBeCloseTo(520 / 780, 1);
  });

  it('a large portrait picture is scaled down into the frame', () => {
    const p = planEpubImage({ natW: 1300, natH: 1130, ...base });
    expect(p.mode).toBe('full');
    expect(p.w).toBe(760);
    expect(p.h).toBeLessThanOrEqual(1188);
  });

  it('a wide high-resolution map (900×665) goes on a two-page spread', () => {
    const p = planEpubImage({ natW: 900, natH: 665, ...base });
    expect(p.mode).toBe('spread');
    expect(p.w).toBeLessThanOrEqual(2 * 960 * 0.94 + 1);
    expect(p.h).toBeLessThanOrEqual(1400 * 0.94 + 1);
    expect(p.w / p.h).toBeCloseTo(900 / 665, 1);
    expect(p.w).toBeGreaterThan(960); // справді ширша за одну сторінку
  });

  it('a wide but low-resolution picture does not become a spread', () => {
    const p = planEpubImage({ natW: 600, natH: 451, ...base }); // на розворот треба було б ×2.9
    expect(p.mode).toBe('full');
    expect(p.w).toBeLessThanOrEqual(760);
  });

  it('portrait pictures never become a spread, however large', () => {
    expect(planEpubImage({ natW: 1500, natH: 2200, ...base }).mode).toBe('full');
  });

  it('a thin banner goes inline at text width instead of alone on a page or a spread', () => {
    const p = planEpubImage({ natW: 1536, natH: 120, ...base });
    expect(p.mode).toBe('inline');
    expect(p.w).toBe(760);
    expect(planEpubImage({ natW: 1063, natH: 258, ...base }).mode).toBe('inline');
  });

  it('inline pictures are never wider than the text', () => {
    expect(planEpubImage({ natW: 900, natH: 40, ...base, maxUpscale: 0.5 }).w).toBeLessThanOrEqual(760);
  });
});

/** RGBA-полотно w×h, залите кольолм bg, з прямокутниками [x0, y0, x1, y1, колір] */
function canvas(w: number, h: number, bg: [number, number, number, number], rects: Array<[number, number, number, number, number[]]> = []) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) data.set(bg, i * 4);
  for (const [x0, y0, x1, y1, c] of rects) {
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) data.set([c[0], c[1], c[2], c[3] ?? 255], (y * w + x) * 4);
  }
  return data;
}

describe('contentBounds', () => {
  const WHITE: [number, number, number, number] = [255, 255, 255, 255];

  it('finds the content on a white canvas', () => {
    const b = contentBounds(canvas(200, 100, WHITE, [[50, 20, 150, 60, [0, 0, 0, 255]]]), 200, 100)!;
    expect(b.x0).toBeCloseTo(0.25, 5);
    expect(b.x1).toBeCloseTo(0.75, 5);
    expect(b.y0).toBeCloseTo(0.2, 5);
    expect(b.y1).toBeCloseTo(0.6, 5);
  });

  it('takes a dark or coloured canvas as the background as well', () => {
    const b = contentBounds(canvas(100, 100, [10, 10, 10, 255], [[30, 40, 70, 80, [240, 240, 240, 255]]]), 100, 100)!;
    expect([b.x0, b.y0, b.x1, b.y1]).toEqual([0.3, 0.4, 0.7, 0.8]);
    const c = contentBounds(canvas(100, 100, [200, 40, 40, 255], [[10, 10, 20, 20, [255, 255, 255, 255]]]), 100, 100)!;
    expect([c.x0, c.y0, c.x1, c.y1]).toEqual([0.1, 0.1, 0.2, 0.2]);
  });

  it('treats transparent pixels as background (white on paper)', () => {
    const b = contentBounds(canvas(100, 100, [0, 0, 0, 0], [[40, 40, 60, 60, [20, 20, 20, 255]]]), 100, 100)!;
    expect([b.x0, b.y0, b.x1, b.y1]).toEqual([0.4, 0.4, 0.6, 0.6]);
  });

  it('keeps content that touches the edges (a column of covers over the full height)', () => {
    const b = contentBounds(canvas(140, 100, WHITE, [[30, 0, 110, 100, [90, 90, 90, 255]]]), 140, 100)!;
    expect(b.y0).toBe(0);
    expect(b.y1).toBe(1);
    expect(b.x0).toBeCloseTo(30 / 140, 5);
    expect(b.x1).toBeCloseTo(110 / 140, 5);
  });

  it('does not see through faint noise but also does not miss faint marks', () => {
    // шум JPEG ±8 навколо білого фону не вважається вмістом, світло-сіра позначка (різниця 40) — вважається
    const data = canvas(120, 80, WHITE, [[60, 30, 70, 40, [215, 215, 215, 255]]]);
    for (let i = 0; i < 120 * 80; i++) if (i % 7 === 0) data[i * 4] = 249;
    const b = contentBounds(data, 120, 80)!;
    expect([b.x0, b.y0, b.x1, b.y1]).toEqual([0.5, 0.375, 70 / 120, 0.5]);
  });

  it('gives up when there is no plain background: a photo to the edges, a gradient, a noisy scan, a blank page', () => {
    const gradient = new Uint8ClampedArray(100 * 100 * 4);
    for (let y = 0; y < 100; y++) for (let x = 0; x < 100; x++) gradient.set([x * 2.5, y * 2.5, 128, 255], (y * 100 + x) * 4);
    expect(contentBounds(gradient, 100, 100)).toBeNull();
    const noisy = new Uint8ClampedArray(100 * 100 * 4);
    for (let i = 0; i < 100 * 100; i++) noisy.set([(i * 37) % 256, (i * 91) % 256, (i * 53) % 256, 255], i * 4);
    expect(contentBounds(noisy, 100, 100)).toBeNull();
    expect(contentBounds(canvas(100, 100, WHITE), 100, 100)).toBeNull();
    expect(contentBounds(canvas(4, 4, WHITE), 4, 4)).toBeNull();
  });

  it('gives up when a corner is not background (content in a corner of a coloured canvas)', () => {
    const data = canvas(100, 100, WHITE, [[0, 0, 30, 30, [0, 0, 0, 255]]]);
    expect(contentBounds(data, 100, 100)).toBeNull();
  });
});

describe('planTrimmedImage', () => {
  const base = { sheetW: 960, sheetH: 1400, textW: 760, frameW: 760, frameH: 1188 };
  const bounds = (x0: number, y0: number, x1: number, y1: number) => ({ x0, y0, x1, y1 });

  it('a title page drawn small on a landscape canvas (1300×1130) is cropped and fills the page height', () => {
    // «Best Served Cold»: напис посередині, автор угорі, знак видавництва внизу
    const t = planTrimmedImage({ natW: 1300, natH: 1130, ...base }, bounds(385 / 1300, 105 / 1130, 920 / 1300, 1070 / 1130))!;
    expect(t).not.toBeNull();
    expect(t.plan.mode).toBe('full');
    expect(t.plan.h).toBeGreaterThan(1100);
    expect(t.plan.h).toBeLessThanOrEqual(1188);
    expect(t.plan.w).toBeLessThanOrEqual(760);
    // вміст став майже вдвічі більшим, ніж коли вписували все полотно (×0.585)
    expect(t.plan.w / t.crop.w).toBeGreaterThan(1.1);
    // обрізано з невеликим запасом, а не впритул
    expect(t.crop.x).toBeLessThan(385);
    expect(t.crop.x + t.crop.w).toBeGreaterThan(920);
    expect(t.crop.x).toBeGreaterThan(300);
  });

  it('a column of pictures with white sides (1390×1186) loses the sides and fills the frame', () => {
    const t = planTrimmedImage({ natW: 1390, natH: 1186, ...base }, bounds(315 / 1390, 0, 1075 / 1390, 1))!;
    expect(t.plan.mode).toBe('full');
    expect(t.crop.y).toBe(0);
    expect(t.crop.h).toBe(1186);
    expect(t.plan.h).toBeGreaterThan(1100);
  });

  it('a wide map with a white border gets bigger on the spread', () => {
    const before = planEpubImage({ natW: 1200, natH: 900, ...base });
    expect(before.mode).toBe('spread');
    const t = planTrimmedImage({ natW: 1200, natH: 900, ...base }, bounds(0.12, 0.1, 0.88, 0.9))!;
    expect(t.plan.mode).toBe('spread');
    // сама картинка після обрізання коротша, але її вміст (мапа) на розвороті більший
    expect(t.plan.w / t.crop.w).toBeGreaterThan((before.w / 1200) * 1.12);
    expect(t.plan.w).toBeLessThanOrEqual(2 * 960);
  });

  it('leaves alone a picture whose margins are small, one that is cropped into a banner or a small thing, and thin strips', () => {
    expect(planTrimmedImage({ natW: 1300, natH: 1130, ...base }, bounds(0.02, 0.02, 0.98, 0.98))).toBeNull();
    // вміст — смужка 1000×120 на полотні 1300×1130: обрізане було б банером у тексті
    expect(planTrimmedImage({ natW: 1300, natH: 1130, ...base }, bounds(0.1, 0.45, 0.87, 0.55))).toBeNull();
    // маленький вміст на великому полотні: його довелося б збільшувати ×2.7 — лишається як є
    expect(planTrimmedImage({ natW: 1300, natH: 1130, ...base }, bounds(0.4, 0.4, 0.6, 0.6))).toBeNull();
    // сама картинка — смужка: іде в тексті
    expect(planTrimmedImage({ natW: 1536, natH: 120, ...base }, bounds(0.2, 0.1, 0.8, 0.9))).toBeNull();
    expect(planTrimmedImage({ natW: 1300, natH: 1130, ...base }, null)).toBeNull();
  });

  it('a low-resolution title page is enlarged up to ×2.5 so that it still fills the page', () => {
    // 450×680 сторінкова картинка з полями (було ×1.69): обрізане вміст 286×560 вписується в рамку зі збільшенням ×2.1
    const t = planTrimmedImage({ natW: 450, natH: 680, ...base }, bounds(0.2, 0.1, 0.8, 0.9))!;
    expect(t.plan.mode).toBe('full');
    expect(t.plan.h).toBeGreaterThan(1100);
    expect(t.plan.w / t.crop.w).toBeLessThanOrEqual(2.5);
  });

  it('content that would need more than ×2.5 is shown at ×2.5 when that still fills a good part of the page', () => {
    // сторінка 600×1000, вміст 180×400 посередині: у рамку він вписався б із ×2.8
    const t = planTrimmedImage({ natW: 600, natH: 1000, ...base }, bounds(0.35, 0.3, 0.65, 0.7))!;
    expect(t.plan.mode).toBe('full');
    expect(t.plan.w / t.crop.w).toBeCloseTo(2.5, 1);
    expect(t.plan.w * t.plan.h).toBeGreaterThan(0.3 * 760 * 1188);
  });

  it('a small ornament on a big canvas (a sword, a vignette, a logo) stays small', () => {
    // 1418×1079 з орнаментом 15%×26% посередині — це не титул, а шмуцтитул
    expect(planTrimmedImage({ natW: 1418, natH: 1079, ...base }, bounds(0.43, 0.21, 0.58, 0.47))).toBeNull();
    expect(planTrimmedImage({ natW: 1300, natH: 991, ...base }, bounds(0.49, 0.16, 0.51, 0.34))).toBeNull();
  });

  it('a small thing that lacks pixels is left alone instead of being stretched over the page', () => {
    expect(planTrimmedImage({ natW: 1300, natH: 1130, ...base }, bounds(0.4, 0.4, 0.6, 0.6))).toBeNull();
    expect(planTrimmedImage({ natW: 600, natH: 1000, ...base }, bounds(0.45, 0.45, 0.55, 0.55))).toBeNull();
  });

  it('keeps the author’s idea of how large the content is: no more than ×2.2 of what the canvas gave it', () => {
    // вміст 540×700 на полотні 1300×1130: у рамку ліг би із ×1.4 (це ×2.4 від ×0.585), лишаємо ×2.2
    const t = planTrimmedImage({ natW: 1300, natH: 1130, ...base }, bounds(0.3, 0.2, 0.7, 0.8))!;
    expect(t.plan.mode).toBe('full');
    expect(t.plan.w / t.crop.w).toBeCloseTo((760 / 1300) * 2.2, 2);
    expect(t.plan.w).toBeLessThan(760);
  });
});

describe('localizeStandardHeading', () => {
  it('translates standard service headings in Ukrainian books', () => {
    expect(localizeStandardHeading('Annotation', 'uk')).toBe('Анотація');
    expect(localizeStandardHeading('Prologue', 'uk-UA')).toBe('Пролог');
    expect(localizeStandardHeading('  epilogue. ', 'uk')).toBe('Епілог');
    expect(localizeStandardHeading('About the Author', 'uk')).toBe('Про автора');
    expect(localizeStandardHeading('Table of Contents', 'uk')).toBe('Зміст');
  });

  it('keeps upper case and works line by line', () => {
    expect(localizeStandardHeading('ANNOTATION', 'uk')).toBe('АНОТАЦІЯ');
    expect(localizeStandardHeading('Prologue\nРозділ 1', 'uk')).toBe('Пролог\nРозділ 1');
  });

  it('leaves everything else alone', () => {
    expect(localizeStandardHeading('Annotation', 'en-US')).toBe('Annotation');
    expect(localizeStandardHeading('Annotation', 'ru')).toBe('Annotation');
    expect(localizeStandardHeading('Annotation', '')).toBe('Annotation');
    expect(localizeStandardHeading('Annotation', undefined)).toBe('Annotation');
    expect(localizeStandardHeading('Prologue to a story', 'uk')).toBe('Prologue to a story'); // не точний збіг
    expect(localizeStandardHeading('Розділ 1', 'uk')).toBe('Розділ 1');
    expect(localizeStandardHeading('Анотація', 'uk')).toBe('Анотація');
  });
});

describe('isPageLike', () => {
  it('portrait page-sized pictures only', () => {
    expect(isPageLike(450, 680)).toBe(true);
    expect(isPageLike(508, 800)).toBe(true);
    expect(isPageLike(900, 665)).toBe(false); // альбомна
    expect(isPageLike(134, 154)).toBe(false); // мініатюра
    expect(isPageLike(300, 440)).toBe(false); // замала
    expect(isPageLike(100, 900)).toBe(false); // надто витягнута
  });
});

describe('isInternalHref', () => {
  it('separates internal links from external ones', () => {
    expect(isInternalHref('chapter2.xhtml#a1')).toBe(true);
    expect(isInternalHref('#note1')).toBe(true);
    expect(isInternalHref('https://example.com')).toBe(false);
    expect(isInternalHref('mailto:a@b.c')).toBe(false);
    expect(isInternalHref('')).toBe(false);
    expect(isInternalHref(null)).toBe(false);
  });
});

describe('mergeSamePageToc', () => {
  it('merges neighbours on one page, but never dividers or entries without a page', () => {
    const merged = mergeSamePageToc([
      { label: 'Частина 1', isDivider: true, pageNumber: 5 },
      { label: 'Розділ 1', pageNumber: 5 },
      { label: 'Народження в могилі', pageNumber: 5 },
      { label: 'Розділ 2', pageNumber: 9 },
      { label: 'Без сторінки' },
      { label: 'Також без' },
    ]);
    expect(merged.map((m) => m.label)).toEqual([
      'Частина 1',
      'Розділ 1. Народження в могилі',
      'Розділ 2',
      'Без сторінки',
      'Також без',
    ]);
  });

  it('does not mutate the input', () => {
    const items = [
      { label: 'Розділ 1.', pageNumber: 1 },
      { label: 'Назва', pageNumber: 1 },
    ];
    expect(mergeSamePageToc(items)).toHaveLength(1);
    expect(items[0].label).toBe('Розділ 1.');
    expect(items).toHaveLength(2);
  });
});
