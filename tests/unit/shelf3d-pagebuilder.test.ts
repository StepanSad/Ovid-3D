import { describe, expect, it, vi } from 'vitest';

vi.mock('epubjs', () => ({ default: () => ({}) }));
vi.mock('../../src/db', () => ({ db: {} }));

import {
  PAGE_FRAME,
  PageBuilder,
  isHardLineBlock,
  isHeadingOnlyBody,
  isNotesOnlyBody,
  notesBlockHeight,
} from '../../src/components/shelf3d/useBookPages';
import { detectNotes } from '../../src/components/shelf3d/epubNotes';
import {
  STYLE_BOLD,
  STYLE_ITALIC,
  STYLE_NOTE,
  chunksToRichText,
  countNotes,
  hasStyles,
  stripStyles,
  wrapStyled,
} from '../../src/components/shelf3d/richText';

// Моноширинна «міра»: 24px-шрифт ≈ 12px на символ (курсив і жирний міряються так само), заголовок (31px) ≈ 16px
const measure = (font: string, s: string) => s.length * (font.includes('31px') ? 16 : 12);
const LH = PAGE_FRAME.lineHeightNormal;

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

const SAME_STYLE_SEAM = /([-])[^-]*\1/;

describe('PageBuilder.addGap', () => {
  it('does nothing at the top of a page', () => {
    const b = new PageBuilder(measure);
    b.addGap();
    expect(b.items).toHaveLength(0);
  });

  it('puts a blank line between paragraphs, and the next paragraph starts without an indent', () => {
    const b = new PageBuilder(measure);
    b.addText('Перший абзац.', 'P');
    b.addGap();
    b.addText('Після розриву сцени.', 'P');
    b.flush();
    const items = b.pages[0].items;
    expect(items).toHaveLength(3);
    expect(items[0].indentFirst).toBe(true);
    expect(items[1].lines).toEqual([]);
    expect(items[1].spaceBefore).toBe(LH);
    expect(items[2].indentFirst).toBe(false);
  });

  it('starts a new page instead of leaving a gap in the last lines of a page', () => {
    const b = new PageBuilder(measure);
    b.addText('Абзац.', 'P');
    while (PAGE_FRAME.height - b.used >= 3 * LH) b.addText('Ще один короткий абзац.', 'P');
    expect(b.pages).toHaveLength(0);
    b.addGap();
    expect(b.pages).toHaveLength(1);
    expect(b.items).toHaveLength(0);
  });
});

describe('PageBuilder.addTopSpace', () => {
  it('lowers the text only on an empty page', () => {
    const b = new PageBuilder(measure);
    b.addTopSpace(5);
    expect(b.items).toHaveLength(1);
    expect(b.items[0].spaceBefore).toBe(5 * LH);
    b.addTopSpace(5);
    expect(b.items).toHaveLength(1);
    const c = new PageBuilder(measure);
    c.addText('Текст.', 'P');
    c.addTopSpace(5);
    expect(c.items).toHaveLength(1);
  });
});

describe('aligned paragraphs', () => {
  it('keeps alignment on the item, has no indent and no hyphenation', () => {
    const b = new PageBuilder(measure);
    b.addText('Присвячується моїм найщирішим друзям і прихильникам чудових історій, яких вистачило б на цілу книгу.', 'P', {
      align: 'center',
    });
    b.flush();
    const [item] = b.pages[0].items;
    expect(item.align).toBe('center');
    expect(item.indentFirst).toBe(false);
    expect(item.lines!.length).toBeGreaterThan(1);
    for (const line of item.lines!) expect(line.endsWith('-')).toBe(false);
  });

  it('the paragraph after an aligned one starts without an indent', () => {
    const b = new PageBuilder(measure);
    b.addText('Епіграф.', 'P', { align: 'right' });
    b.addText('Звичайний абзац після епіграфа.', 'P');
    b.flush();
    const items = b.pages[0].items;
    expect(items[0].align).toBe('right');
    expect(items[1].align).toBeUndefined();
    expect(items[1].indentFirst).toBe(false);
  });
});

describe('PageBuilder.addLines (lines split by <br>)', () => {
  const verse = ['Wild nights! Wild nights!', 'Were I with thee,', 'Wild nights should be', 'Our luxury!'];

  it('keeps every source line as a line of its own, left-aligned and unjustified', () => {
    const b = new PageBuilder(measure);
    b.addLines(verse, 'left');
    b.flush();
    const [item] = b.pages[0].items;
    // короткі слова склеюються з наступним нерозривним пробілом («I with»), решта рядків лишається як у джерелі
    expect(item.lines!.map((l) => l.replace(/ /g, ' '))).toEqual(verse);
    expect(item.align).toBe('left');
    expect(item.indentFirst).toBe(false);
    expect(item.endsParagraph).toBe(true);
  });

  it('wraps a line that is wider than the page, without hyphenation', () => {
    const b = new PageBuilder(measure);
    const long = 'слово '.repeat(30).trim(); // 179 символів ≈ 2150px при ширині 760
    b.addLines(['Коротко', long], 'left');
    b.flush();
    const lines = b.pages[0].items[0].lines!;
    expect(lines[0]).toBe('Коротко');
    expect(lines.length).toBeGreaterThan(2);
    expect(lines.slice(1).join(' ').replace(/ /g, ' ')).toBe(long);
    for (const line of lines) expect(measure('', line)).toBeLessThanOrEqual(PAGE_FRAME.width);
  });

  it('centres a dedication and keeps italics', () => {
    const b = new PageBuilder(measure);
    const italic = chunksToRichText([{ text: 'The ', style: 0 }, { text: 'Devil’s Paw', style: STYLE_ITALIC }]);
    b.addLines(['This one is for', italic], 'center');
    b.flush();
    const [item] = b.pages[0].items;
    expect(item.align).toBe('center');
    expect(hasStyles(item.lines![1])).toBe(true);
    expect(stripStyles(item.lines![1])).toBe('The Devil’s Paw');
  });

  it('ignores empty lines and does nothing for no lines', () => {
    const b = new PageBuilder(measure);
    b.addLines(['', '   ', ''], 'left');
    expect(b.items).toHaveLength(0);
    b.addLines(['Раз', '', 'Два'], 'left');
    expect(b.items[0].lines).toEqual(['Раз', 'Два']);
  });

  it('never overflows a page and keeps at least two lines on each side of a page break', () => {
    const b = new PageBuilder(measure);
    for (let k = 0; k < 40; k++) {
      b.addText('Абзац між віршами, який трохи заповнює сторінку. '.repeat(1 + (k % 4)), 'P');
      b.addLines(verse, 'left');
      if (k % 3 === 0) b.addGap();
    }
    b.flush();
    expect(b.pages.length).toBeGreaterThan(3);
    for (const page of b.pages) expect(pageHeight(page.items)).toBeLessThanOrEqual(PAGE_FRAME.height);
  });
});

describe('front matter pages start on their own leaf (startOnRecto / endLeaf)', () => {
  const isBlank = (p: { items: unknown[] }) => p.items.length === 0;
  const title = (n: number) => ({ type: 'image' as const, dataUrl: `data:${n}`, w: 760, h: 661, isFullPage: true });

  it('startOnRecto adds a blank left page only when the next page would be a left one', () => {
    const empty = new PageBuilder(measure);
    empty.startOnRecto();
    expect(empty.pages).toHaveLength(1); // порожня ліва, далі — права
    expect(isBlank(empty.pages[0])).toBe(true);

    const afterOne = new PageBuilder(measure);
    afterOne.addText('Перша сторінка.', 'P');
    afterOne.startOnRecto(); // сторінка 0 заповнена, наступна — 1, права
    expect(afterOne.pages).toHaveLength(1);

    const afterTwo = new PageBuilder(measure);
    afterTwo.addText('Раз.', 'P');
    afterTwo.flush();
    afterTwo.addText('Два.', 'P');
    afterTwo.startOnRecto(); // сторінки 0 і 1 заповнені, наступна — 2, ліва → спершу порожня
    expect(afterTwo.pages).toHaveLength(3);
    expect(isBlank(afterTwo.pages[2])).toBe(true);
  });

  it('endLeaf leaves the back of a recto page clean, once, and not after a left page', () => {
    const b = new PageBuilder(measure);
    b.startOnRecto();
    b.addText('Присвячується друзям.', 'P', { align: 'center' });
    b.endLeaf();
    expect(b.pages).toHaveLength(3); // [порожня, присвята, чистий зворот]
    expect(isBlank(b.pages[2])).toBe(true);
    b.endLeaf();
    expect(b.pages).toHaveLength(3); // вдруге нічого не додає

    const left = new PageBuilder(measure);
    left.addText('Текст на лівій сторінці.', 'P');
    left.endLeaf(); // сторінка 0 — ліва: наступна (1) — права, зворот не потрібен
    expect(left.pages).toHaveLength(1);
  });

  it('two title pages in a row each get their own leaf: the second one is not glued to the back of the first', () => {
    const b = new PageBuilder(measure);
    b.pushRectoPage(title(1));
    b.pushRectoPage(title(2));
    b.addText('Колофон.', 'P');
    b.flush();
    // [порожня | титул 1] [зворот | титул 2] [зворот | колофон]
    expect(isBlank(b.pages[0])).toBe(true);
    expect(b.pages[1].items[0].dataUrl).toBe('data:1');
    expect(isBlank(b.pages[2])).toBe(true);
    expect(b.pages[3].items[0].dataUrl).toBe('data:2');
    expect(isBlank(b.pages[4])).toBe(true);
    expect(b.pages[5].items[0].type).toBe('text');
    expect([1, 3, 5].every((i) => i % 2 === 1)).toBe(true);
  });

  it('a standalone text page after a title page starts on the right, its back stays clean, the next file starts on a right page', () => {
    const b = new PageBuilder(measure);
    b.pushRectoPage(title(1)); // [порожня | титул] [зворот | …]
    b.startSpine();
    b.startOnRecto(); // сторінка 3 уже права — порожньої не додає
    b.addText('Присвячується Ґрейс.', 'P', { align: 'center' });
    b.endLeaf();
    b.startSpine();
    b.addText('Пролог.', 'H1');
    b.flush();
    expect(b.pages[3].items[0].align).toBe('center');
    expect(isBlank(b.pages[4])).toBe(true);
    expect(b.pages[5].items[0].isHeading).toBe(true);
  });
});

describe('PageBuilder.addPlateUnderHeading', () => {
  const plate = (w: number, h: number) => ({ type: 'image' as const, dataUrl: 'data:map', w, h, isFullPage: true });

  it('puts a full-page picture under a lone heading on the same page, scaled to fit', () => {
    const b = new PageBuilder(measure);
    b.addText('Map', 'H2');
    const ok = b.addPlateUnderHeading(plate(760, PAGE_FRAME.height));
    expect(ok).toBe(true);
    expect(b.pages).toHaveLength(1);
    const [heading, image] = b.pages[0].items;
    expect(heading.isHeading).toBe(true);
    expect(image.type).toBe('image');
    expect(image.isFullPage).toBe(false);
    expect(image.h!).toBeLessThan(PAGE_FRAME.height);
    expect(image.w! / image.h!).toBeCloseTo(760 / PAGE_FRAME.height, 1);
    expect(pageHeight(b.pages[0].items)).toBeLessThanOrEqual(PAGE_FRAME.height);
    // сторінка закрита: наступний текст починається з нової
    b.addText('Пролог.', 'P');
    expect(b.pages).toHaveLength(1);
    expect(b.items).toHaveLength(1);
  });

  it('keeps the cropped part of the picture when it is scaled under the heading', () => {
    const b = new PageBuilder(measure);
    b.addText('Map', 'H2');
    const crop = { x: 120, y: 8, w: 640, h: 940 };
    expect(b.addPlateUnderHeading({ ...plate(640, PAGE_FRAME.height), crop })).toBe(true);
    expect(b.pages[0].items[1].crop).toEqual(crop);
  });

  it('does not touch a heading with text after it, an empty page, or a picture that would become too small', () => {
    const withText = new PageBuilder(measure);
    withText.addText('Розділ', 'H2');
    withText.addText('Абзац після заголовка.', 'P');
    expect(withText.addPlateUnderHeading(plate(700, 500))).toBe(false);

    const empty = new PageBuilder(measure);
    expect(empty.addPlateUnderHeading(plate(700, 500))).toBe(false);

    const tooTall = new PageBuilder(measure);
    tooTall.addText('Map', 'H2');
    expect(tooTall.addPlateUnderHeading(plate(300, PAGE_FRAME.height * 3))).toBe(false);
    expect(tooTall.items).toHaveLength(1);
  });
});

describe('notes at the bottom of the page', () => {
  const marker = (label: string) => wrapStyled(label, STYLE_NOTE);
  const words = (n: number) => 'слово '.repeat(n).trim();
  /** Висота сторінки разом з примітками внизу */
  const fullHeight = (page: { items: any[]; notes?: { lines: string[] }[] }) => pageHeight(page.items) + notesBlockHeight(page.notes as any);

  it('reserves room for the note and stores it on the page of the line that refers to it', () => {
    const b = new PageBuilder(measure);
    b.addText(`Федврен і Пейшенс${marker('1')} завжди охоче обговорювали можливість написання історії.`, 'P', {
      notes: [{ label: '1', text: 'Тут і далі прим. пер.' }],
    });
    b.flush();
    const page = b.pages[0];
    expect(page.notes).toHaveLength(1);
    // підпис — перший токен примітки, далі її текст
    expect(page.notes![0].lines[0].startsWith(marker('1'))).toBe(true);
    expect(stripStyles(page.notes![0].lines.join(' '))).toContain('прим. пер.');
    expect(notesBlockHeight(page.notes)).toBe(
      PAGE_FRAME.noteRuleGap + page.notes![0].lines.length * PAGE_FRAME.noteLineHeight
    );
    expect(fullHeight(page)).toBeLessThanOrEqual(PAGE_FRAME.height);
  });

  it('counts the room for notes: a line that would fit alone but not with its note goes to the next page', () => {
    const b = new PageBuilder(measure);
    b.addText('Абзац.', 'P');
    const oneLineNote = { label: '1', text: 'Коротка примітка.' };
    const noteH = PAGE_FRAME.noteRuleGap + PAGE_FRAME.noteLineHeight;
    // заповнюємо сторінку так, щоб лишилось місце для рядка, але не для рядка з приміткою
    while (PAGE_FRAME.height - b.used >= 2 * PAGE_FRAME.lineHeightNormal + noteH) b.addText('Ще один короткий абзац.', 'P');
    while (PAGE_FRAME.height - b.used >= PAGE_FRAME.lineHeightNormal + noteH) b.addText('Ще один короткий абзац.', 'P');
    expect(PAGE_FRAME.height - b.used).toBeGreaterThanOrEqual(PAGE_FRAME.lineHeightNormal);
    expect(b.pages).toHaveLength(0);
    b.addText(`Рядок із приміткою${marker('1')}.`, 'P', { notes: [oneLineNote] });
    b.flush();
    expect(b.pages).toHaveLength(2);
    expect(b.pages[0].notes).toBeUndefined();
    expect(b.pages[1].notes).toHaveLength(1);
    for (const page of b.pages) expect(fullHeight(page)).toBeLessThanOrEqual(PAGE_FRAME.height);
  });

  it('puts the note of every line on the page where that line ends up', () => {
    const b = new PageBuilder(measure);
    // один абзац на дві сторінки: перша примітка — на початку, друга — в кінці
    const long = `Початок${marker('1')} ${words(2400)}${marker('2')} кінець.`;
    b.addText(long, 'P', {
      notes: [
        { label: '1', text: 'Перша.' },
        { label: '2', text: 'Друга.' },
      ],
    });
    b.flush();
    expect(b.pages.length).toBeGreaterThanOrEqual(2);
    const labels = b.pages.map((p) => (p.notes || []).map((n) => stripStyles(n.lines[0]).slice(0, 1)));
    expect(labels[0]).toEqual(['1']);
    expect(labels[labels.length - 1]).toEqual(['2']);
    // кожна примітка на сторінці, де стоїть її маркер
    b.pages.forEach((p) => {
      const markers = p.items.reduce((n, it) => n + (it.lines || []).reduce((m, l) => m + countNotes(l), 0), 0);
      expect(markers).toBe((p.notes || []).length);
    });
  });

  it('shows one note once even when the page refers to it twice', () => {
    const b = new PageBuilder(measure);
    const note = { label: '1', text: 'Спільна примітка.' };
    b.addText(`Перше${marker('1')} місце.`, 'P', { notes: [note] });
    b.addText(`Друге${marker('1')} місце.`, 'P', { notes: [note] });
    b.flush();
    expect(b.pages[0].notes).toHaveLength(1);
  });

  it('handles a verse block with notes and keeps them with their lines', () => {
    const b = new PageBuilder(measure);
    b.addLines([`Рядок один${marker('1')}`, 'Рядок два', `Рядок три${marker('2')}`], 'left', [
      { label: '1', text: 'Про перший.' },
      { label: '2', text: 'Про третій.' },
    ]);
    b.flush();
    expect(b.pages[0].notes).toHaveLength(2);
    expect(fullHeight(b.pages[0])).toBeLessThanOrEqual(PAGE_FRAME.height);
  });

  it('cuts an enormous note instead of letting it eat the page', () => {
    const b = new PageBuilder(measure);
    b.addText(`Слово${marker('1')}.`, 'P', { notes: [{ label: '1', text: words(1500) }] });
    b.flush();
    const lines = b.pages[0].notes![0].lines;
    expect(lines).toHaveLength(PAGE_FRAME.noteMaxLines);
    expect(lines[lines.length - 1].endsWith('…')).toBe(true);
    expect(fullHeight(b.pages[0])).toBeLessThanOrEqual(PAGE_FRAME.height);
  });

  it('never lays out more than the page holds when text and notes are mixed', () => {
    const b = new PageBuilder(measure);
    for (let k = 0; k < 120; k++) {
      const withNote = k % 3 === 0;
      const text = `Абзац номер ${k} ${words(8 + (k % 40))}${withNote ? marker(String(k)) : ''} і кінець.`;
      b.addText(text, 'P', { notes: withNote ? [{ label: String(k), text: `Примітка ${k}. ${words(3 + (k % 25))}` }] : undefined });
      if (k % 17 === 5) b.addGap();
    }
    b.flush();
    expect(b.pages.length).toBeGreaterThan(5);
    for (const page of b.pages) expect(fullHeight(page)).toBeLessThanOrEqual(PAGE_FRAME.height);
    const withNotes = b.pages.filter((p) => p.notes && p.notes.length > 0);
    expect(withNotes.length).toBeGreaterThan(3);
  });

  it('does not add notes to the height when a page has none', () => {
    expect(notesBlockHeight(undefined)).toBe(0);
    expect(notesBlockHeight([])).toBe(0);
    const two = notesBlockHeight([{ lines: ['а', 'б'] }, { lines: ['в'] }]);
    expect(two).toBe(PAGE_FRAME.noteRuleGap + 3 * PAGE_FRAME.noteLineHeight + PAGE_FRAME.noteParaGap);
  });
});

describe('files that only hold notes', () => {
  const body = (html: string) => new DOMParser().parseFromString(`<html><body>${html}</body></html>`, 'text/html').body;
  const chapter = body(
    '<p>Федврен і Пейшенс<a href="note1.xhtml#note_1">[1]</a> завжди охоче обговорювали можливість написання історії Шістьох герцогств.</p>'
  );
  const note = body('<h1 id="note_1"> 1 <br/> </h1><div class="paragraph">Терпляча (<em>англ</em>.).</div>');
  const detection = detectNotes([
    { key: 'ch.xhtml', body: chapter },
    { key: 'note1.xhtml', body: note },
  ]);

  it('recognises a file whose text all went to the page bottoms, with or without a title of the section', () => {
    expect(isNotesOnlyBody(note, detection.skip)).toBe(true);
    const withTitle = body('<h2>Примітки</h2><h1 id="n1"> 1 </h1><p id="t1">Текст примітки до першого слова.</p>');
    const det = detectNotes([
      { key: 'c.xhtml', body: body('<p>Слово<a href="n.xhtml#n1">1</a> і ще слова, щоб абзац був довгий.</p>') },
      { key: 'n.xhtml', body: withTitle },
    ]);
    expect(isNotesOnlyBody(withTitle, det.skip)).toBe(true);
  });

  it('does not take chapters, pictures or files with ordinary text left for notes files', () => {
    expect(isNotesOnlyBody(chapter, detection.skip)).toBe(false);
    expect(isNotesOnlyBody(body('<p>Звичайний текст без приміток.</p>'), detection.skip)).toBe(false);
    const mixed = body('<p>Звичайний абзац книжки, що стоїть перед приміткою.</p><h1 id="n9"> 9 </h1><p>Примітка.</p>');
    const det = detectNotes([
      { key: 'c.xhtml', body: body('<p>Слово<a href="n.xhtml#n9">9</a> і ще слова, щоб абзац був довгий.</p>') },
      { key: 'n.xhtml', body: mixed },
    ]);
    expect(isNotesOnlyBody(mixed, det.skip)).toBe(false);
    expect(isNotesOnlyBody(body('<img src="a.jpg"/>'), detection.skip)).toBe(false);
  });

  it('recognises a lone short title such as "Примітки", but not a chapter or a picture page', () => {
    expect(isHeadingOnlyBody(body('<h1> Примітки <br/> </h1>'))).toBe(true);
    expect(isHeadingOnlyBody(body('<h2>Notes</h2>'))).toBe(true);
    expect(isHeadingOnlyBody(body('<h1>Розділ 1</h1><p>Текст розділу.</p>'))).toBe(false);
    expect(isHeadingOnlyBody(body('<h1>Примітки</h1><img src="a.jpg"/>'))).toBe(false);
    expect(isHeadingOnlyBody(body('<h1>Дуже довга назва частини, яка триває і триває, і триває, і триває, і триває, і триває ще довше</h1>'))).toBe(false);
    expect(isHeadingOnlyBody(body(''))).toBe(false);
  });
});

describe('isHardLineBlock', () => {
  it('accepts several short lines', () => {
    expect(isHardLineBlock(['Вірш рядок один', 'Вірш рядок два', 'Вірш рядок три'])).toBe(true);
    expect(isHardLineBlock(['Адреса', 'Київ'])).toBe(true);
  });

  it('rejects a single line, long lines and big blocks', () => {
    expect(isHardLineBlock(['Один рядок'])).toBe(false);
    expect(isHardLineBlock(['Заголовок', 'Довгий абзац, який конвертер порізав на рядки. '.repeat(3)])).toBe(false);
    expect(isHardLineBlock(Array.from({ length: 12 }, () => 'Рядок із шістдесяти знаків, щоб разом вийшло забагато для вірша'))).toBe(false);
  });

  it('measures the visible text, not the style markers', () => {
    const line = wrapStyled('а'.repeat(95), STYLE_BOLD);
    expect(isHardLineBlock([line, line])).toBe(true);
    expect(isHardLineBlock([wrapStyled('а'.repeat(101), STYLE_BOLD), 'б'])).toBe(false);
  });
});

describe('styled text in PageBuilder', () => {
  const rich = (parts: Array<[string, number]>) => chunksToRichText(parts.map(([text, style]) => ({ text, style })));

  it('keeps the words in order and glues hyphenated pieces of an italic word together', () => {
    const b = new PageBuilder(measure);
    const sentence = 'Він вирішив неодмінно розповісти про найнеймовірніші пригоди, які траплялися з ним у подорожах. ';
    const text = rich([[sentence.repeat(6), STYLE_ITALIC]]);
    b.addText(text, 'P');
    b.flush();
    const lines = b.pages[0].items[0].lines!;
    expect(lines.length).toBeGreaterThan(3);
    for (const line of lines) {
      expect(SAME_STYLE_SEAM.test(line)).toBe(false);
    }
    const rejoined = lines
      .map((l) => stripStyles(l))
      .join(' ')
      .replace(/-\s/g, '')
      .replace(/\s+/g, ' ')
      .replace(/ /g, ' ');
    expect(rejoined.replace(/\s/g, '')).toBe(sentence.repeat(6).replace(/\s/g, ''));
  });

  it('drops styles in headings', () => {
    const b = new PageBuilder(measure);
    b.addText(wrapStyled('Заголовок', STYLE_ITALIC), 'H2');
    b.flush();
    const [item] = b.pages[0].items;
    expect(item.isHeading).toBe(true);
    expect(item.lines).toEqual(['Заголовок']);
  });

  it('turns a "* * *" paragraph into a centred scene break', () => {
    const b = new PageBuilder(measure);
    b.addText('Абзац.', 'P');
    b.addText('* * *', 'P');
    b.addText('Новий абзац.', 'P');
    b.flush();
    const items = b.pages[0].items;
    expect(items[1].centered).toBe(true);
    expect(items[2].indentFirst).toBe(false);
  });
});
