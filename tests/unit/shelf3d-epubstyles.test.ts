import { describe, expect, it } from 'vitest';
import {
  FRONT_MATTER_TEXT_END,
  STANDALONE_FRONT_TEXT_MAX,
  bytesFingerprint,
  endsFrontMatter,
  findNavigationBlocks,
  findTocHeadings,
  headingKey,
  inkBounds,
  isNavigationBlock,
  isOrnamentBounds,
  isStandaloneFrontPage,
} from '../../src/components/shelf3d/epubContents';
import {
  emptyStyleSheet,
  parseDeclarations,
  parseFontSize,
  parseStyleSheet,
  resolveStyle,
} from '../../src/components/shelf3d/epubStyles';

const doc = (html: string) => new DOMParser().parseFromString(`<html><body>${html}</body></html>`, 'text/html');

/** CSS у стилі Calibre, як у «Найкраще подавати холодною» */
const CALIBRE_CSS = `
.bold { font-weight: bold }
.italic { font-style: italic }
.calibre { display: block; font-size: 1em; text-align: justify; margin: 0 5pt }
.calibre_ { display: block; text-align: center; text-indent: 0; margin: 0 }
.calibre_8 { display: block; text-indent: 1em; margin: 0 }
.calibre_16 { display: block; margin: 0 0 0 2em }
.calibre_17 { display: block; text-align: center; text-indent: 0; margin: 0 0 0 2em }
.calibre_20 { display: block; text-indent: 0; margin: 0 }
.calibre1 { font-size: 0.75em }
.calibre4 { font-size: 1.41667em; line-height: 1.2 }
@page { margin-bottom: 5pt; margin-top: 5pt }
`;

describe('parseDeclarations / parseFontSize', () => {
  it('reads alignment, weight, style and size', () => {
    expect(parseDeclarations('text-align: center; font-weight: bold; font-style: italic; font-size: 1.5em')).toEqual({
      align: 'center',
      bold: true,
      italic: true,
      size: 1.5,
    });
    expect(parseDeclarations('font-weight: 700').bold).toBe(true);
    expect(parseDeclarations('font-weight: 400').bold).toBe(false);
    expect(parseDeclarations('font-style: normal').italic).toBe(false);
  });

  it('understands margin shorthand for the left margin', () => {
    expect(parseDeclarations('margin: 0 0 0 2em').marginLeft).toBe(2);
    expect(parseDeclarations('margin: 0 5pt').marginLeft).toBeCloseTo(5 / 12, 5);
    expect(parseDeclarations('margin-left: 1.5em').marginLeft).toBe(1.5);
    expect(parseDeclarations('margin: 0').marginLeft).toBe(0);
  });

  it('converts font sizes to multipliers', () => {
    expect(parseFontSize('1.41667em')).toBeCloseTo(1.41667, 5);
    expect(parseFontSize('120%')).toBeCloseTo(1.2, 5);
    expect(parseFontSize('12pt')).toBe(1);
    expect(parseFontSize('16px')).toBe(1);
    expect(parseFontSize('larger')).toBeCloseTo(1.2, 5);
    expect(parseFontSize('garbage')).toBeUndefined();
  });
});

describe('parseStyleSheet + resolveStyle', () => {
  const sheet = parseStyleSheet(CALIBRE_CSS);

  it('applies class rules and ignores at-rules', () => {
    const d = doc('<p class="calibre_17">текст</p>');
    const style = resolveStyle(d.querySelector('p')!, sheet);
    expect(style.align).toBe('center');
  });

  it('inherits alignment from the body class (justify) when the paragraph has none', () => {
    const d = doc('<p class="calibre_8">текст</p>');
    d.body.className = 'calibre';
    const style = resolveStyle(d.querySelector('p')!, sheet);
    expect(style.align).toBe('justify');
  });

  it('inherits bold/italic from spans and multiplies font sizes down the chain', () => {
    const d = doc('<p class="calibre_20"><span class="calibre4"><span class="bold">Пролог</span></span></p>');
    const span = d.querySelector('span.bold')!;
    const style = resolveStyle(span, sheet);
    expect(style.bold).toBe(true);
    expect(style.size).toBeCloseTo(1.41667, 4);
  });

  it('accumulates left margin of nested blockquotes', () => {
    const d = doc('<blockquote class="calibre_16"><blockquote class="calibre_17"><span>x</span></blockquote></blockquote>');
    const inner = d.querySelectorAll('blockquote')[1];
    const style = resolveStyle(inner, sheet);
    expect(style.marginLeft).toBe(4);
    expect(style.align).toBe('center');
  });

  it('knows default tag styles (em, strong, center) and inline style attributes', () => {
    const d = doc('<p>а <em>б</em> <strong>в</strong></p><center><p>г</p></center><p style="text-align:right">д</p>');
    const sheet0 = emptyStyleSheet();
    expect(resolveStyle(d.querySelector('em')!, sheet0).italic).toBe(true);
    expect(resolveStyle(d.querySelector('strong')!, sheet0).bold).toBe(true);
    expect(resolveStyle(d.querySelectorAll('p')[1], sheet0).align).toBe('center');
    expect(resolveStyle(d.querySelectorAll('p')[2], sheet0).align).toBe('right');
  });

  it('skips complex selectors instead of applying them wrongly', () => {
    const s = parseStyleSheet('div p { text-align: center } p:first-child { font-weight: bold } .a > .b { font-style: italic }');
    const d = doc('<div><p class="b">x</p></div>');
    const style = resolveStyle(d.querySelector('p')!, s);
    expect(style.align).toBeUndefined();
    expect(style.bold).toBe(false);
    expect(style.italic).toBe(false);
  });

  it('lets later rules override earlier ones and tag.class beat class', () => {
    const s = parseStyleSheet('.x { text-align: left } .x { text-align: right } p.x { text-align: center }');
    const d = doc('<p class="x">t</p>');
    expect(resolveStyle(d.querySelector('p')!, s).align).toBe('center');
  });
});

describe('headingKey / findTocHeadings', () => {
  it('normalises case, punctuation and spaces', () => {
    expect(headingKey('  Пролог.  Бенна Меркатто рятує життя ')).toBe('пролог бенна меркатто рятує життя');
    expect(headingKey('«ЧАСТИНА 1: Талін»')).toBe('частина 1 талін');
  });

  const blocks = (...texts: string[]) => texts.map((text) => ({ text }));
  const long = 'Сходило сонце, нагадуючи кольором зіпсовану кров. '.repeat(6);

  it('finds a chapter heading written as a plain paragraph', () => {
    const found = findTocHeadings(blocks('Пролог. Бенна Меркатто рятує життя', long), [
      { key: headingKey('Пролог. Бенна Меркатто рятує життя'), level: 2 },
    ]);
    expect([...found.keys()]).toEqual([0]);
    expect(found.get(0)).toEqual({ level: 2, span: 1 });
  });

  it('keeps the level of a part (entry with children)', () => {
    const found = findTocHeadings(blocks('Частина 1. Талін', 'Щоб мати хорошого ворога, обери друга.', long), [
      { key: headingKey('Частина 1. Талін'), level: 1 },
    ]);
    expect(found.get(0)?.level).toBe(1);
  });

  it('joins a heading split into two blocks (number + title)', () => {
    const found = findTocHeadings(blocks('Розділ 1', 'Народження в могилі', long), [
      { key: headingKey('Розділ 1. Народження в могилі'), level: 2 },
    ]);
    expect(found.get(0)).toEqual({ level: 2, span: 2 });
  });

  it('accepts a longer heading than the TOC label ("Пролог. Назва" vs "Пролог")', () => {
    const found = findTocHeadings(blocks('Пролог. Бенна Меркатто', long), [{ key: headingKey('Пролог'), level: 2 }]);
    expect(found.has(0)).toBe(true);
  });

  it('does not mistake ordinary text for a heading', () => {
    const found = findTocHeadings(blocks(long, long, 'Отрута'), [{ key: headingKey('Отрута'), level: 2 }]);
    // перший блок — довгий абзац: далі шукати немає сенсу
    expect(found.size).toBe(0);
  });

  it('matches by anchor when the TOC entry points inside a file', () => {
    const found = findTocHeadings(
      [{ text: long }, { text: 'Назва зовсім інша', id: 'ch2' }, { text: long }],
      [{ key: 'щось інше', level: 2, anchor: 'ch2' }]
    );
    expect([...found.keys()]).toEqual([1]);
  });

  it('handles several entries pointing to one file, in order', () => {
    const found = findTocHeadings(blocks('Частина 2. Вестпорт', 'Отрута', long), [
      { key: headingKey('Частина 2. Вестпорт'), level: 1 },
      { key: headingKey('Отрута'), level: 2 },
    ]);
    expect(found.get(0)?.level).toBe(1);
    expect(found.get(1)?.level).toBe(2);
  });
});

describe('inkBounds / isOrnamentBounds', () => {
  /** Біле полотно w×h із темним прямокутником (x0,y0)–(x1,y1) */
  function canvas(w: number, h: number, rect?: [number, number, number, number]) {
    const data = new Uint8ClampedArray(w * h * 4).fill(255);
    if (rect) {
      for (let y = rect[1]; y < rect[3]; y++) {
        for (let x = rect[0]; x < rect[2]; x++) {
          const k = (y * w + x) * 4;
          data[k] = data[k + 1] = data[k + 2] = 10;
        }
      }
    }
    return data;
  }

  it('finds the ink bounding box and returns null for a blank canvas', () => {
    expect(inkBounds(canvas(100, 100), 100, 100)).toBeNull();
    const b = inkBounds(canvas(100, 100, [40, 10, 60, 50]), 100, 100)!;
    expect(b.x0).toBeCloseTo(0.4, 5);
    expect(b.x1).toBeCloseTo(0.6, 5);
    expect(b.y0).toBeCloseTo(0.1, 5);
    expect(b.y1).toBeCloseTo(0.5, 5);
  });

  it('ignores transparent pixels', () => {
    const data = new Uint8ClampedArray(10 * 10 * 4); // повністю прозорий
    expect(inkBounds(data, 10, 10)).toBeNull();
  });

  it('flags a small ornament on a big canvas (the sword page) but not title pages, maps or small images', () => {
    const sword = { x0: 0.485, y0: 0.16, x1: 0.515, y1: 0.34 };
    expect(isOrnamentBounds(sword, 1300, 991)).toBe(true);
    const titlePage = { x0: 0.28, y0: 0.08, x1: 0.72, y1: 0.95 };
    expect(isOrnamentBounds(titlePage, 1300, 1130)).toBe(false);
    const map = { x0: 0.02, y0: 0.03, x1: 0.98, y1: 0.97 };
    expect(isOrnamentBounds(map, 2000, 1200)).toBe(false);
    const adCovers = { x0: 0.3, y0: 0.2, x1: 0.8, y1: 0.8 };
    expect(isOrnamentBounds(adCovers, 1390, 1186)).toBe(false);
    // дрібна картинка лишається як є: вона й так не розтягується
    expect(isOrnamentBounds({ x0: 0.4, y0: 0.4, x1: 0.6, y1: 0.6 }, 134, 154)).toBe(false);
  });
});

describe('isNavigationBlock / findNavigationBlocks', () => {
  const calibreToc = `
    <div class="calibre1"><h1>Annotation</h1><div class="paragraph">Анотація книжки, у якій немає жодного посилання.</div></div>
    <hr/>
    <ul class="calibre4"><li><a href="#TOC_1">Автор</a><ul>
      <li></li>
      <li><a href="index_split_002.xhtml#a">Розділ 1</a></li>
      <li><a href="index_split_003.xhtml#b">Розділ 2</a></li>
      <li><a href="index_split_004.xhtml#c">Розділ 3</a></li>
    </ul></li></ul>`;

  it('finds the outermost Calibre contents list inside a document and leaves the annotation alone', () => {
    const d = doc(calibreToc);
    const found = findNavigationBlocks(d.body);
    expect(found).toHaveLength(1);
    expect(found[0].tagName).toBe('UL');
    expect(found[0].classList.contains('calibre4')).toBe(true);
    expect(isNavigationBlock(d.querySelector('div.calibre1')!)).toBe(false);
  });

  it('does not touch ordinary lists, notes with back-links or lists of external links', () => {
    const plain = doc('<ul><li>Яйця</li><li>Борошно</li><li>Молоко</li></ul>');
    expect(findNavigationBlocks(plain.body)).toHaveLength(0);

    const notes = doc(`<ol>
      <li><a href="#r1">↩</a> Перша примітка з довгим поясненням того, що саме мав на увазі автор у цьому місці.</li>
      <li><a href="#r2">↩</a> Друга примітка з не менш довгим поясненням і ще кількома словами для ваги.</li>
      <li><a href="#r3">↩</a> Третя примітка, у якій теж забагато тексту, щоб це вважалося навігацією.</li>
    </ol>`);
    expect(findNavigationBlocks(notes.body)).toHaveLength(0);

    const external = doc(
      '<ul><li><a href="https://a.example">Один</a></li><li><a href="https://b.example">Два</a></li><li><a href="mailto:x@y.z">Три</a></li></ul>'
    );
    expect(findNavigationBlocks(external.body)).toHaveLength(0);
  });

  it('needs at least three internal links', () => {
    const two = doc('<ul><li><a href="#a">Один</a></li><li><a href="#b">Два</a></li></ul>');
    expect(findNavigationBlocks(two.body)).toHaveLength(0);
  });

  it('treats any <nav> as navigation', () => {
    const d = doc('<nav epub:type="toc"><ol><li><a href="#a">Один</a></li></ol></nav><p>Текст</p>');
    const found = findNavigationBlocks(d.body);
    expect(found).toHaveLength(1);
    expect(found[0].tagName).toBe('NAV');
  });

  it('finds a container of link-only paragraphs, but not a paragraph with inline cross-references', () => {
    const div = doc('<div class="toc"><p><a href="a.xhtml">Розділ 1</a></p><p><a href="b.xhtml">Розділ 2</a></p><p><a href="c.xhtml">Розділ 3</a></p></div>');
    expect(findNavigationBlocks(div.body)).toHaveLength(1);

    const prose = doc(
      '<div><p>Дивіться <a href="#a">першу главу</a>, <a href="#b">другу</a> і <a href="#c">третю</a>, де автор докладно розповідає про всі ці події та їхні наслідки для героїв.</p></div>'
    );
    expect(findNavigationBlocks(prose.body)).toHaveLength(0);
  });
});

describe('isStandaloneFrontPage / endsFrontMatter', () => {
  const base = { frontMatter: true, textLength: 0, imageCount: 1, hasHeading: false, isContents: false, isCover: false };

  it('takes a title picture file, a dedication and a half-title as standalone pages', () => {
    expect(isStandaloneFrontPage(base)).toBe(true); // файл лише з картинкою (титул)
    expect(isStandaloneFrontPage({ ...base, imageCount: 0, textLength: 68 })).toBe(true); // присвята
    expect(isStandaloneFrontPage({ ...base, imageCount: 1, textLength: 120 })).toBe(true); // піваркуш: картинка й назва
    expect(isStandaloneFrontPage({ ...base, imageCount: 0, textLength: STANDALONE_FRONT_TEXT_MAX })).toBe(true);
  });

  it('leaves the imprint, chapters, contents, cover and empty files alone', () => {
    expect(isStandaloneFrontPage({ ...base, imageCount: 0, textLength: STANDALONE_FRONT_TEXT_MAX + 1 })).toBe(false); // імпринт з анотацією
    expect(isStandaloneFrontPage({ ...base, textLength: 200, hasHeading: true })).toBe(false); // розділ
    expect(isStandaloneFrontPage({ ...base, frontMatter: false })).toBe(false); // основний текст уже почався
    expect(isStandaloneFrontPage({ ...base, isContents: true })).toBe(false);
    expect(isStandaloneFrontPage({ ...base, isCover: true })).toBe(false);
    expect(isStandaloneFrontPage({ ...base, imageCount: 0, textLength: 0 })).toBe(false);
  });

  it('front matter ends with the first heading or the first long file', () => {
    expect(endsFrontMatter(100, true)).toBe(true);
    expect(endsFrontMatter(FRONT_MATTER_TEXT_END, false)).toBe(true);
    expect(endsFrontMatter(FRONT_MATTER_TEXT_END - 1, false)).toBe(false);
    expect(endsFrontMatter(0, false)).toBe(false);
  });
});

describe('bytesFingerprint', () => {
  it('is equal for identical content and differs for different content or length', () => {
    const a = new Uint8Array(20000).map((_, i) => (i * 31) % 251);
    const b = a.slice();
    expect(bytesFingerprint(a)).toBe(bytesFingerprint(b));
    b[1000] ^= 0xff;
    // вибірка може не зачепити змінений байт, але довжина та решта збігаються лише для тієї самої картинки
    const c = a.slice(0, 19999);
    expect(bytesFingerprint(c)).not.toBe(bytesFingerprint(a));
    const d = a.map((v) => (v + 1) & 0xff);
    expect(bytesFingerprint(d)).not.toBe(bytesFingerprint(a));
  });
});
