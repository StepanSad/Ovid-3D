import { describe, expect, it } from 'vitest';
import {
  STYLE_BOLD,
  STYLE_END,
  STYLE_ITALIC,
  STYLE_NOTE,
  chunksToRichText,
  countNotes,
  fontForStyle,
  hasNoteMarker,
  hasStyles,
  measureRich,
  mergeStyleRuns,
  normalizeToken,
  segmentsOf,
  splitAtBreaks,
  stripStyles,
  unwrapStyled,
  wrapStyled,
} from '../../src/components/shelf3d/richText';

const FONTS = { normal: 'N', italic: 'I', bold: 'B', boldItalic: 'BI' };

describe('wrapStyled / unwrapStyled', () => {
  it('leaves plain words alone and round-trips styled ones', () => {
    expect(wrapStyled('слово', 0)).toBe('слово');
    for (const style of [STYLE_ITALIC, STYLE_BOLD, STYLE_ITALIC | STYLE_BOLD]) {
      const token = wrapStyled('слово', style);
      expect(hasStyles(token)).toBe(true);
      expect(token.endsWith(STYLE_END)).toBe(true);
      expect(unwrapStyled(token)).toEqual({ core: 'слово', style });
      expect(stripStyles(token)).toBe('слово');
    }
    expect(unwrapStyled('слово')).toEqual({ core: 'слово', style: 0 });
  });
});

describe('segmentsOf', () => {
  it('splits a line into style segments, keeping plain spaces between tokens', () => {
    const line = `звичайне ${wrapStyled('курсив', STYLE_ITALIC)} ${wrapStyled('жирне', STYLE_BOLD)} кінець`;
    expect(segmentsOf(line)).toEqual([
      { text: 'звичайне ', style: 0 },
      { text: 'курсив', style: STYLE_ITALIC },
      { text: ' ', style: 0 },
      { text: 'жирне', style: STYLE_BOLD },
      { text: ' кінець', style: 0 },
    ]);
  });

  it('returns one plain segment for text without markers', () => {
    expect(segmentsOf('просто текст')).toEqual([{ text: 'просто текст', style: 0 }]);
  });
});

describe('chunksToRichText', () => {
  it('wraps each styled word in its own self-contained token', () => {
    const out = chunksToRichText([
      { text: 'Він мав ', style: 0 },
      { text: 'один добрий меч', style: STYLE_ITALIC },
      { text: ' і вмів ним.', style: 0 },
    ]);
    const words = out.split(' ');
    expect(words).toEqual([
      'Він',
      'мав',
      wrapStyled('один', STYLE_ITALIC),
      wrapStyled('добрий', STYLE_ITALIC),
      wrapStyled('меч', STYLE_ITALIC),
      'і',
      'вмів',
      'ним.',
    ]);
    expect(stripStyles(out)).toBe('Він мав один добрий меч і вмів ним.');
  });

  it('merges a drop cap with the rest of the word and takes the style of most letters', () => {
    const out = chunksToRichText([
      { text: 'Д', style: 0 },
      { text: 'жаппо Меркатто', style: STYLE_ITALIC },
    ]);
    expect(out.split(' ')).toEqual([wrapStyled('Джаппо', STYLE_ITALIC), wrapStyled('Меркатто', STYLE_ITALIC)]);
  });

  it('keeps non-breaking spaces inside words and collapses ordinary whitespace', () => {
    const out = chunksToRichText([{ text: '  в лісі \n\t  там ', style: 0 }]);
    expect(out).toBe('в лісі там');
  });

  it('handles bold + italic together', () => {
    const out = chunksToRichText([{ text: 'слово', style: STYLE_ITALIC | STYLE_BOLD }]);
    expect(unwrapStyled(out)).toEqual({ core: 'слово', style: 3 });
  });
});

describe('normalizeToken', () => {
  it('rewraps a token with mixed styles using the majority style', () => {
    const mixed = `в ${wrapStyled('лісі', STYLE_ITALIC)}`;
    expect(unwrapStyled(normalizeToken(mixed))).toEqual({ core: 'в лісі', style: STYLE_ITALIC });
  });

  it('keeps already self-contained tokens and strips stray markers from plain ones', () => {
    const t = wrapStyled('слово', STYLE_BOLD);
    expect(normalizeToken(t)).toBe(t);
    expect(normalizeToken('слово')).toBe('слово');
  });
});

describe('splitAtBreaks', () => {
  const t = (text: string, style = 0) => ({ text, style });
  const br = () => ({ text: ' ', style: 0, br: true });
  const words = (lines: { text: string }[][]) => lines.map((l) => l.map((c) => c.text).join('').trim());

  it('keeps an ordinary paragraph as one group with one line', () => {
    const groups = splitAtBreaks([t('Звичайний '), t('абзац', STYLE_ITALIC), t(' тексту.')]);
    expect(groups).toHaveLength(1);
    expect(groups[0]).toHaveLength(1);
  });

  it('turns a single <br> into a line break inside the paragraph', () => {
    const groups = splitAtBreaks([t('Рядок один'), br(), t('Рядок два'), br(), t('Рядок три')]);
    expect(groups).toHaveLength(1);
    expect(words(groups[0])).toEqual(['Рядок один', 'Рядок два', 'Рядок три']);
  });

  it('turns two or more <br> in a row into a paragraph break', () => {
    const groups = splitAtBreaks([t('Перший'), br(), br(), t('Другий'), br(), br(), br(), t('Третій')]);
    expect(groups.map(words)).toEqual([['Перший'], ['Другий'], ['Третій']]);
  });

  it('ignores whitespace between breaks, and leading or trailing <br>', () => {
    const groups = splitAtBreaks([br(), br(), t('Початок'), br(), t('  \n  '), br(), t('Кінець'), br()]);
    expect(groups.map(words)).toEqual([['Початок'], ['Кінець']]);
    expect(splitAtBreaks([br(), t('   '), br()])).toEqual([]);
  });

  it('does not mistake a newline text node for a <br>', () => {
    const groups = splitAtBreaks([t('Слово'), t('\n'), t('ще слово')]);
    expect(groups).toHaveLength(1);
    expect(groups[0]).toHaveLength(1);
  });

  it('keeps styled chunks inside their line', () => {
    const groups = splitAtBreaks([t('The '), t('Devil’s Paw', STYLE_ITALIC), br(), t('The '), t('Totem', STYLE_ITALIC)]);
    expect(groups[0]).toHaveLength(2);
    expect(groups[0][0][1]).toEqual({ text: 'Devil’s Paw', style: STYLE_ITALIC });
  });
});

describe('mergeStyleRuns', () => {
  const it1 = (s: string) => wrapStyled(s, STYLE_ITALIC);

  it('glues the pieces of a hyphenated styled word back into one token', () => {
    const line = `слово ${it1('про')}${it1('да')}${it1('вати')} мої`;
    expect(mergeStyleRuns(line)).toBe(`слово ${it1('продавати')} мої`);
  });

  it('does not join words separated by a space, nor tokens of different styles', () => {
    const spaced = `${it1('один')} ${it1('два')}`;
    expect(mergeStyleRuns(spaced)).toBe(spaced);
    const mixed = `${wrapStyled('жирне', STYLE_BOLD)}${it1('курсив')}`;
    expect(mergeStyleRuns(mixed)).toBe(mixed);
  });

  it('moves a line-end hyphen inside the styled word', () => {
    expect(mergeStyleRuns(`текст ${it1('ре')}-`)).toBe(`текст ${it1('ре-')}`);
    // дефіс після звичайного слова лишається як є
    expect(mergeStyleRuns('текст пере-')).toBe('текст пере-');
  });

  it('leaves plain lines alone and never changes the visible text', () => {
    expect(mergeStyleRuns('звичайний рядок')).toBe('звичайний рядок');
    const line = `${it1('а')}${it1('б')}${wrapStyled('в', STYLE_BOLD)}${wrapStyled('г', STYLE_BOLD)} ${it1('д')}-`;
    expect(stripStyles(mergeStyleRuns(line))).toBe(stripStyles(line));
  });
});

describe('note markers (STYLE_NOTE)', () => {
  const t = (text: string, style = 0) => ({ text, style });
  const note = (label: string, n = 0) => ({ text: label, style: 0, note: n });
  const mk = (label: string) => wrapStyled(label, STYLE_NOTE);

  it('round-trips and is recognised', () => {
    const token = mk('1');
    expect(hasStyles(token)).toBe(true);
    expect(hasNoteMarker(token)).toBe(true);
    expect(hasNoteMarker(wrapStyled('слово', STYLE_ITALIC))).toBe(false);
    expect(unwrapStyled(token)).toEqual({ core: '1', style: STYLE_NOTE });
    expect(stripStyles(`Пейшенс${token}`)).toBe('Пейшенс1');
  });

  it('counts markers per line, also when two stand next to each other', () => {
    expect(countNotes('звичайний рядок')).toBe(0);
    expect(countNotes(`слово${mk('1')} ще слово${mk('2')}${mk('3')}`)).toBe(3);
    expect(countNotes(wrapStyled('курсив', STYLE_ITALIC))).toBe(0);
  });

  it('glues a marker to the word before it (no space) and keeps it as a separate segment', () => {
    const out = chunksToRichText([t('Федврен і Пейшенс'), note('1'), t(' завжди охоче')]);
    expect(out).toBe(`Федврен і Пейшенс${mk('1')} завжди охоче`);
    expect(out.split(' ')[2]).toBe(`Пейшенс${mk('1')}`);
    expect(segmentsOf(out.split(' ')[2])).toEqual([
      { text: 'Пейшенс', style: 0 },
      { text: '1', style: STYLE_NOTE },
    ]);
  });

  it('glues a marker to the word before it even when the source has a space there', () => {
    expect(chunksToRichText([t('слово '), note('2'), t(' далі')])).toBe(`слово${mk('2')} далі`);
    // на початку тексту приклеювати нема до чого
    expect(chunksToRichText([note('1'), t(' слово')])).toBe(`${mk('1')} слово`);
  });

  it('pulls closing punctuation up to a marker that is separated from it by a space, but not a dash or a word', () => {
    expect(chunksToRichText([t('слово '), note('8'), t(' , далі')])).toBe(`слово${mk('8')}, далі`);
    expect(chunksToRichText([t('слово'), note('8'), t(' .')])).toBe(`слово${mk('8')}.`);
    expect(chunksToRichText([t('слово'), note('1'), t(' — далі')])).toBe(`слово${mk('1')} — далі`);
    expect(chunksToRichText([t('слово'), note('1'), t(' далі, ще')])).toBe(`слово${mk('1')} далі, ще`);
  });

  it('keeps the italic of words around a marker that sits in source whitespace (Calibre: </em> <a><sup>[8]</sup></a> <em>, …)', () => {
    const out = chunksToRichText([t('ріг', STYLE_ITALIC), t(' '), note('8'), t(' '), t(', фруктові', STYLE_ITALIC)]);
    expect(out).toBe(`${wrapStyled('ріг', STYLE_ITALIC)}${mk('8')}${wrapStyled(',', STYLE_ITALIC)} ${wrapStyled('фруктові', STYLE_ITALIC)}`);
    expect(countNotes(out)).toBe(1);
  });

  it('glues punctuation that follows a marker without a space, and stacked markers', () => {
    expect(chunksToRichText([t('слово'), note('1'), t(', далі')])).toBe(`слово${mk('1')}, далі`);
    expect(chunksToRichText([t('слово'), note('1'), note('2'), t('.')])).toBe(`слово${mk('1')}${mk('2')}.`);
    // слово, яке починається після пробілу, не склеюється з маркером
    expect(chunksToRichText([t('а'), note('1'), t(' б')])).toBe(`а${mk('1')} б`);
  });

  it('keeps the italic style of the word that carries the marker', () => {
    const out = chunksToRichText([t('курсив', STYLE_ITALIC), note('3'), t(' звичайно')]);
    expect(out).toBe(`${wrapStyled('курсив', STYLE_ITALIC)}${mk('3')} звичайно`);
    // нормалізація токена не губить ні курсив, ні маркер
    expect(normalizeToken(out.split(' ')[0])).toBe(`${wrapStyled('курсив', STYLE_ITALIC)}${mk('3')}`);
  });

  it('normalizeToken keeps the marker as a segment of its own', () => {
    expect(normalizeToken(`Пейшенс${mk('1')}`)).toBe(`Пейшенс${mk('1')}`);
    const mixed = `в${NBSP_PLUS_ITALIC()}${mk('4')}`;
    const normalized = normalizeToken(mixed);
    expect(countNotes(normalized)).toBe(1);
    expect(stripStyles(normalized)).toBe(stripStyles(mixed));
  });

  it('does not merge neighbouring markers (every marker is one note)', () => {
    const line = `слово${mk('1')}${mk('2')}`;
    expect(mergeStyleRuns(line)).toBe(line);
    expect(countNotes(mergeStyleRuns(line))).toBe(2);
  });

  it('is drawn with the small marker font and measured with it', () => {
    const fonts = { normal: 'N', italic: 'I', bold: 'B', boldItalic: 'BI', note: 'S', noteRaise: 8 };
    expect(fontForStyle(fonts, STYLE_NOTE)).toBe('S');
    expect(fontForStyle({ normal: 'N', italic: 'I', bold: 'B', boldItalic: 'BI' }, STYLE_NOTE)).toBe('N');
    const measure = (font: string, text: string) => text.length * (font === 'S' ? 5 : 10);
    expect(measureRich(`слово${mk('12')}`, fonts, measure)).toBe(5 * 10 + 2 * 5);
  });

  function NBSP_PLUS_ITALIC() {
    return ` ${wrapStyled('лісі', STYLE_ITALIC)}`;
  }
});

describe('measureRich / fontForStyle', () => {
  const measure = (font: string, text: string) => text.length * (font === 'I' ? 9 : font === 'B' ? 12 : font === 'BI' ? 13 : 10);

  it('measures segments with the font of their style', () => {
    const line = `аа ${wrapStyled('бб', STYLE_ITALIC)} ${wrapStyled('вв', STYLE_BOLD)}`;
    // «аа » + «бб» (курсив) + « » + «вв» (жирний)
    expect(measureRich(line, FONTS, measure)).toBe(3 * 10 + 2 * 9 + 1 * 10 + 2 * 12);
  });

  it('measures plain text with the normal font', () => {
    expect(measureRich('привіт', FONTS, measure)).toBe(60);
  });

  it('picks the font for each style', () => {
    expect(fontForStyle(FONTS, 0)).toBe('N');
    expect(fontForStyle(FONTS, STYLE_ITALIC)).toBe('I');
    expect(fontForStyle(FONTS, STYLE_BOLD)).toBe('B');
    expect(fontForStyle(FONTS, 3)).toBe('BI');
  });
});
