import { describe, expect, it } from 'vitest';
import { detectNotes, fileKeyOf, labelPrefixLength, noteCore } from '../../src/components/shelf3d/epubNotes';

const body = (html: string) => new DOMParser().parseFromString(`<html><body>${html}</body></html>`, 'text/html').body;

const LONG = 'Федврен і Пейшенс завжди охоче обговорювали можливість написання історії Шістьох герцогств, тому я переконав себе.';

describe('detectNotes: separate note files with a label heading (Calibre from FB2)', () => {
  const chapter = body(`<p>${LONG.replace('Пейшенс', 'Пейшенс<a href="note1.xhtml#note_1">[1]</a>')}</p><p>Наступний абзац без приміток, довгий достатньо.</p>`);
  const note1 = body('<h1 id="note_1" class="c"><a id="toc1"></a> 1 <br/> </h1><div class="paragraph">Тут і далі <em>прим. пер.</em></div>');
  const det = detectNotes([
    { key: 'ch1.xhtml', body: chapter },
    { key: 'note1.xhtml', body: note1 },
  ]);

  it('links the reference to the text after the label heading', () => {
    expect(det.refs.size).toBe(1);
    const [a, entry] = Array.from(det.refs)[0];
    expect(a.textContent).toBe('[1]');
    expect(entry.label).toBe('1');
    expect(entry.stripLabel).toBe(false);
    expect(entry.blocks).toHaveLength(1);
    expect(entry.blocks[0].textContent).toContain('прим. пер.');
  });

  it('removes the label and the text of the note from the main flow, and nothing else', () => {
    expect(det.skip.has(note1.querySelector('h1')!)).toBe(true);
    expect(det.skip.has(note1.querySelector('div')!)).toBe(true);
    expect(det.skip.has(note1.querySelector('em')!)).toBe(true);
    expect(det.skip.has(chapter.querySelector('p')!)).toBe(false);
  });
});

describe('detectNotes: notes in the same file (back-link + anchor)', () => {
  const html = `
    <p>— Це правда, — погодився Кенніт. Для проби він додав: — І саме тому нами править жадібність<a class="footnote-link" id="b3" href="#f3">3</a>.</p>
    <p class="Snoska"><a id="f3" href="#b3">3</a> Баньйо (франц.)&nbsp;— тюрма для рабів, бордель.</p>`;
  const b = body(html);
  const det = detectNotes([{ key: 'sec.xhtml', body: b }]);

  it('takes the reference in the text, not the back-link inside the note', () => {
    expect(det.refs.size).toBe(1);
    const [a, entry] = Array.from(det.refs)[0];
    expect(a.classList.contains('footnote-link')).toBe(true);
    expect(entry.label).toBe('3');
    expect(entry.stripLabel).toBe(true);
    expect(entry.blocks).toEqual([b.querySelector('p.Snoska')]);
    expect(det.refs.has(b.querySelector('.footnote-anchor')!)).toBe(false);
    expect(det.skip.has(b.querySelector('p.Snoska')!)).toBe(true);
    expect(det.skip.has(b.querySelector('p')!)).toBe(false);
  });
});

describe('detectNotes: EPUB3 noteref + aside', () => {
  const b = body(`
    <p>Це текст<a epub:type="noteref" href="#fn1">1</a>, а далі ще слова для довжини абзацу.</p>
    <aside epub:type="footnote" id="fn1"><p>Перша частина примітки.</p><p>Друга частина.</p></aside>`);
  const det = detectNotes([{ key: 'a.xhtml', body: b }]);

  it('collects all paragraphs of the aside and hides the aside with its children', () => {
    expect(det.refs.size).toBe(1);
    const entry = Array.from(det.refs.values())[0];
    expect(entry.blocks).toHaveLength(2);
    expect(entry.stripLabel).toBe(false);
    expect(det.skip.has(b.querySelector('aside')!)).toBe(true);
    for (const p of Array.from(b.querySelectorAll('aside p'))) expect(det.skip.has(p)).toBe(true);
  });
});

describe('detectNotes: one notes file with several notes', () => {
  const chapter = body(
    `<p>Перше слово<a href="n.xhtml#n1">1</a> і далі багато тексту, щоб абзац був довгий.</p><p>Друге<a href="n.xhtml#n2">2</a> та ще слова, щоб було видно.</p>`
  );
  it('stops a label-only note at the next label', () => {
    const notes = body('<h2 id="n1">1</h2><p>Перша примітка.</p><h2 id="n2">2</h2><p>Друга примітка.</p><p>Продовження другої.</p>');
    const det = detectNotes([
      { key: 'c.xhtml', body: chapter },
      { key: 'n.xhtml', body: notes },
    ]);
    const entries = Array.from(det.refs.values());
    expect(entries).toHaveLength(2);
    expect(entries[0].blocks.map((x) => x.textContent)).toEqual(['Перша примітка.']);
    expect(entries[1].blocks.map((x) => x.textContent)).toEqual(['Друга примітка.', 'Продовження другої.']);
  });

  it('understands notes that carry their label in the same paragraph ("1. Текст")', () => {
    const notes = body('<p id="n1">1. Перша примітка.</p><p id="n2">2. Друга примітка.</p>');
    const det = detectNotes([
      { key: 'c.xhtml', body: chapter },
      { key: 'n.xhtml', body: notes },
    ]);
    const entries = Array.from(det.refs.values());
    expect(entries).toHaveLength(2);
    expect(entries[0].stripLabel).toBe(true);
    expect(entries[0].blocks).toEqual([notes.querySelector('#n1')]);
  });

  it('gives several references to one note the same entry', () => {
    const c = body(
      `<p>Перше місце<a href="n.xhtml#n1">1</a> у тексті, достатньо довгому.</p><p>Друге місце<a href="n.xhtml#n1">1</a> в іншому абзаці, теж довгому.</p>`
    );
    const notes = body('<h2 id="n1">1</h2><p>Спільна примітка.</p>');
    const det = detectNotes([
      { key: 'c.xhtml', body: c },
      { key: 'n.xhtml', body: notes },
    ]);
    const entries = Array.from(det.refs.values());
    expect(det.refs.size).toBe(2);
    expect(entries[0]).toBe(entries[1]);
  });
});

describe('detectNotes: things that are not notes', () => {
  it('ignores contents-like links (the link is the whole block) and links inside ignored subtrees', () => {
    const nav = body('<ul><li><a href="c1.xhtml#c1">1</a></li><li><a href="c2.xhtml#c2">2</a></li></ul>');
    const c1 = body('<h1 id="c1">1. Перший розділ</h1><p>Текст.</p>');
    const c2 = body('<h1 id="c2">2. Другий розділ</h1><p>Текст.</p>');
    const files = [
      { key: 'toc.xhtml', body: nav },
      { key: 'c1.xhtml', body: c1 },
      { key: 'c2.xhtml', body: c2 },
    ];
    expect(detectNotes(files).refs.size).toBe(0);
    const inline = body('<ul><li>Дивіться розділ <a href="c1.xhtml#c1">1</a> про початок усієї довгої історії.</li></ul>');
    expect(detectNotes([{ key: 'toc.xhtml', body: inline }, files[1]]).refs.size).toBe(1); // так виглядає й справжня примітка
    expect(detectNotes([{ key: 'toc.xhtml', body: inline, ignore: [inline.querySelector('ul')!] }, files[1]]).refs.size).toBe(0);
  });

  it('ignores external links, long labels, links whose target does not echo the label, and missing targets', () => {
    const c = body(
      `<p>Текст<a href="https://example.com#n1">1</a> раз.</p>
       <p>Текст<a href="n.xhtml#n1">розділ</a> два, довгий абзац для порівняння.</p>
       <p>Текст<a href="n.xhtml#s1">1</a> три, довгий абзац без підпису в цілі.</p>
       <p>Текст<a href="n.xhtml#nope">1</a> чотири, довгий абзац без цілі в файлі.</p>`
    );
    const n = body('<h2 id="n1">1</h2><p>Примітка.</p><h2 id="s1">Розділ без номера</h2><p>Текст розділу.</p>');
    const det = detectNotes([
      { key: 'c.xhtml', body: c },
      { key: 'n.xhtml', body: n },
    ]);
    expect(det.refs.size).toBe(0);
    expect(det.skip.size).toBe(0);
  });

  it('leaves references that have no place for a marker (headings, containers with nested blocks) and keeps their notes in the flow', () => {
    const notes = body('<h2 id="n1">1</h2><p>Примітка до заголовка.</p><h2 id="n2">2</h2><p>Примітка до контейнера.</p>');
    const inHeading = body('<h2>Розділ перший<a href="n.xhtml#n1">1</a></h2><p>Текст розділу, достатньо довгий для порівняння.</p>');
    const inContainer = body('<div>Слова в контейнері<a href="n.xhtml#n2">2</a> і ще трохи слів<p>Вкладений абзац тексту.</p></div>');
    for (const c of [inHeading, inContainer]) {
      const det = detectNotes([{ key: 'c.xhtml', body: c }, { key: 'n.xhtml', body: notes }]);
      expect(det.refs.size).toBe(0);
      expect(det.skip.size).toBe(0);
    }
  });

  it('does not treat a huge block as a note', () => {
    const c = body('<p>Слово<a href="n.xhtml#n1">1</a> і ще кілька слів, щоб абзац був довшим за підпис.</p>');
    const big = body(`<p id="n1">1 ${'дуже довгий текст '.repeat(300)}</p>`);
    expect(detectNotes([{ key: 'c.xhtml', body: c }, { key: 'n.xhtml', body: big }]).refs.size).toBe(0);
  });
});

describe('fileKeyOf', () => {
  it('reduces a path to the lower-case decoded file name', () => {
    expect(fileKeyOf('OEBPS/Text/Note1.xhtml')).toBe('note1.xhtml');
    expect(fileKeyOf('../Text/%D0%BF%D1%80%D0%B8%D0%BC.xhtml')).toBe('прим.xhtml');
    expect(fileKeyOf('broken%E0%A4%A.xhtml')).toBe('broken%e0%a4%a.xhtml');
    expect(fileKeyOf('')).toBe('');
  });
});

describe('noteCore / labelPrefixLength', () => {
  it('strips brackets and dots from labels', () => {
    expect(noteCore('[12]')).toBe('12');
    expect(noteCore(' (3) ')).toBe('3');
    expect(noteCore('*')).toBe('*');
  });

  it('measures the label at the start of a note text, and only a whole label', () => {
    expect(labelPrefixLength('3 Баньйо — тюрма', '3')).toBe(2);
    expect(labelPrefixLength('[3] Баньйо', '[3]')).toBe(4);
    expect(labelPrefixLength('3. Баньйо', '3')).toBe(3);
    expect(labelPrefixLength('Баньйо', '3')).toBe(0);
    expect(labelPrefixLength('30 Баньйо', '3')).toBe(0);
    expect(labelPrefixLength('* Зірочка', '*')).toBe(2);
  });
});
