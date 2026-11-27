import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { buildEpub } from '../../src/utils/convert/epubWriter';
import { detectFormat } from '../../src/utils/convert/detect';
import { fb2ToBook, fb2ZipToBook, sectionLabels } from '../../src/utils/convert/fb2';
import { txtToBook, looksLikeChapterHeading } from '../../src/utils/convert/txt';
import { htmlToBook } from '../../src/utils/convert/html';
import { docxToBook, headingLevelOf } from '../../src/utils/convert/docx';
import { cbzToBook } from '../../src/utils/convert/cbz';
import { chapterTitleFromXhtml, mergeChunksIntoChapters } from '../../src/utils/convert/mobi';
import { convertToEpub } from '../../src/utils/convert/toEpub';
import { decodeText, htmlToXhtmlBody, baseName, extensionOf, imageSize } from '../../src/utils/convert/util';

const enc = (s: string) => new TextEncoder().encode(s);
const PNG_B64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
const png = (n = 0) => new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, n]);

const wellFormed = (xml: string) => new DOMParser().parseFromString(xml, 'application/xml').getElementsByTagName('parsererror').length === 0;

const FB2 = `<?xml version="1.0" encoding="utf-8"?>
<FictionBook xmlns="http://www.gribuser.ru/xml/fictionbook/2.0" xmlns:l="http://www.w3.org/1999/xlink">
<description><title-info><genre>fantasy</genre>
<author><first-name>Робін</first-name><last-name>Гобб</last-name></author>
<book-title>Учень убивці</book-title>
<annotation><p>Анотація тут.</p></annotation>
<coverpage><image l:href="#cover.png"/></coverpage><lang>uk</lang></title-info></description>
<body><title><p>Назва книги</p></title>
<section><title><p>Частина 1</p></title>
<section><title><p>Розділ 1</p><p>Історія</p></title>
<epigraph><p>Епіграф</p><text-author>Автор</text-author></epigraph>
<p>Перший абзац <emphasis>курсив</emphasis> <a l:href="#n1" type="note">[1]</a> & кінець.</p>
<empty-line/><p>Другий.</p><image l:href="#pic.png"/></section>
<section><title><p>Розділ 2</p></title><poem><stanza><v>рядок 1</v><v>рядок 2</v></stanza></poem></section>
</section></body>
<body name="notes"><section id="n1"><title><p>1</p></title><p>Текст примітки</p></section></body>
<binary id="cover.png" content-type="image/png">${PNG_B64}</binary>
<binary id="pic.png" content-type="image/png">${PNG_B64}</binary>
</FictionBook>`;

describe('util', () => {
  it('decodes windows-1251 and UTF-8', () => {
    const map: Record<string, number> = { і: 0xb3 };
    const cp1251 = Array.from('Привіт світ').map((ch) => {
      if (ch === ' ') return 0x20;
      if (map[ch]) return map[ch];
      const c = ch.charCodeAt(0);
      return c >= 0x410 && c <= 0x42f ? c - 0x410 + 0xc0 : c - 0x430 + 0xe0;
    });
    expect(decodeText(new Uint8Array(cp1251))).toBe('Привіт світ');
    expect(decodeText(enc('Привіт світ'))).toBe('Привіт світ');
    expect(decodeText(new Uint8Array([0xef, 0xbb, 0xbf, ...Array.from(enc('Ok'))]))).toBe('Ok');
  });

  it('names and extensions', () => {
    expect(baseName('C:\\x\\Книга.fb2.zip')).toBe('Книга');
    expect(baseName('a.b.txt')).toBe('a.b');
    expect(extensionOf('Книга.FB2.ZIP')).toBe('fb2.zip');
    expect(extensionOf('a.docx')).toBe('docx');
  });

  it('htmlToXhtmlBody gives well-formed XHTML without scripts and attributes', () => {
    const x = htmlToXhtmlBody('<p class="a" onclick="x()">A &amp; B<br>C</p><script>alert(1)</script><img src="a.png">');
    expect(x).not.toContain('script');
    expect(x).not.toContain('onclick');
    expect(x).not.toContain('class=');
    expect(wellFormed(`<body xmlns="http://www.w3.org/1999/xhtml">${x}</body>`)).toBe(true);
  });
});

describe('imageSize', () => {
  it('reads PNG, JPEG and GIF dimensions from the header', () => {
    const pngBytes = new Uint8Array(33);
    pngBytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    new DataView(pngBytes.buffer).setUint32(16, 450);
    new DataView(pngBytes.buffer).setUint32(20, 680);
    expect(imageSize(pngBytes)).toEqual({ w: 450, h: 680 });

    // SOI, APP0 (довжина 16), SOF0: висота 680 (0x02A8), ширина 450 (0x01C2)
    const jpg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, ...Array(14).fill(0), 0xff, 0xc0, 0x00, 0x11, 0x08, 0x02, 0xa8, 0x01, 0xc2, 3, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    expect(imageSize(jpg)).toEqual({ w: 450, h: 680 });

    const gif = new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0xc2, 0x01, 0xa8, 0x02, 0, 0]);
    expect(imageSize(gif)).toEqual({ w: 450, h: 680 });
    expect(imageSize(new Uint8Array([1, 2, 3]))).toBeNull();
  });
});

describe('FB2', () => {
  it('reads metadata, cover, chapters, notes and images', () => {
    const book = fb2ToBook(enc(FB2), 'x.fb2');
    expect(book.title).toBe('Учень убивці');
    expect(book.author).toBe('Робін Гобб');
    expect(book.language).toBe('uk');
    expect(book.cover?.name).toBe('cover.png');
    expect(book.cover?.mediaType).toBe('image/png');
    expect(book.resources.map((r) => r.name).sort()).toEqual(['cover.png', 'pic.png']);

    expect(book.chapters.map((c) => c.title)).toEqual(['', 'Частина 1', 'Розділ 1. Історія', 'Розділ 2', 'Примітки']);
    const ch1 = book.chapters[2].body;
    expect(ch1).toContain('<h2>Розділ 1<br/>Історія</h2>');
    expect(ch1).toContain('<blockquote>');
    expect(ch1).toContain('<i>курсив</i>');
    expect(ch1).toContain('&amp;');
    expect(ch1).not.toContain('<a');
    expect(ch1).toContain('[1]');
    expect(ch1).toContain('<img src="images/pic.png"');
    expect(book.chapters[3].body).toContain('рядок 1');
    expect(book.chapters[4].body).toContain('Текст примітки');
    book.chapters.forEach((c) => expect(wellFormed(`<body xmlns="http://www.w3.org/1999/xhtml">${c.body}</body>`)).toBe(true));
  });

  it('decodes windows-1251 FB2 from the XML declaration', () => {
    const xml = `<?xml version="1.0" encoding="windows-1251"?><FictionBook><description><title-info><book-title>Привіт</book-title></title-info></description><body><section><p>Текст</p></section></body></FictionBook>`;
    const bytes = new Uint8Array(
      Array.from(xml).map((ch) => {
        const c = ch.charCodeAt(0);
        if (c < 0x80) return c;
        if (ch === 'і') return 0xb3;
        return c >= 0x410 && c <= 0x42f ? c - 0x410 + 0xc0 : c - 0x430 + 0xe0;
      })
    );
    expect(fb2ToBook(bytes, 'x.fb2').title).toBe('Привіт');
  });

  it('names annotation and notes in the book language', () => {
    expect(sectionLabels('uk')).toEqual({ annotation: 'Анотація', notes: 'Примітки' });
    expect(sectionLabels('ru').annotation).toBe('Аннотация');
    expect(sectionLabels('en').annotation).toBe('Annotation');
    const en = FB2.replace('<lang>uk</lang>', '<lang>en</lang>');
    const book = fb2ToBook(enc(en), 'x.fb2');
    expect(book.chapters[0].body).toContain('<h2>Annotation</h2>');
    expect(book.chapters[book.chapters.length - 1].title).toBe('Notes');
  });

  it('rejects broken XML', () => {
    expect(() => fb2ToBook(enc('<FictionBook><oops>'), 'x.fb2')).toThrow();
  });

  it('opens .fb2.zip', async () => {
    const zip = new JSZip();
    zip.file('inner.fb2', FB2);
    const book = await fb2ZipToBook(await zip.generateAsync({ type: 'uint8array' }), 'Книга.fb2.zip');
    expect(book.title).toBe('Учень убивці');
  });
});

describe('TXT', () => {
  const LONG1 = 'Перший абзац тексту, який достатньо довгий, щоб бути прозою і не вважатись віршем у цьому тесті.';
  const LONG2 = 'Другий абзац теж достатньо довгий для перевірки роботи функції розбиття на абзаци у цьому файлі.';

  it('splits chapters by «Розділ N» headings', () => {
    const book = txtToBook(enc(`Розділ 1\n\n${LONG1}\n\n${LONG2}\n\nРозділ 2\n\nТретій абзац.`), 'Моя книга.txt');
    expect(book.title).toBe('Моя книга');
    expect(book.chapters.map((c) => c.title)).toEqual(['Розділ 1', 'Розділ 2']);
    expect(book.chapters[0].body).toContain('<h1>Розділ 1</h1>');
    expect(book.chapters[0].body.match(/<p>/g)).toHaveLength(2);
    expect(book.language).toBe('uk');
  });

  it('merges «Розділ N» with a short title line below it', () => {
    const book = txtToBook(enc(`Розділ 3\n\nІсторія з давніх-давен\n\n${LONG1}`), 'x.txt');
    expect(book.chapters[0].title).toBe('Розділ 3. Історія з давніх-давен');
  });

  it('treats each line as a paragraph when there are no blank lines, and joins hard-wrapped prose', () => {
    const lines = ['Перший рядок тексту.', 'Другий рядок тексту.', 'Третій рядок тексту.'].join('\n');
    expect(txtToBook(enc(lines), 'a.txt').chapters[0].body.match(/<p>/g)).toHaveLength(3);

    const wrapped = `${LONG1}\n${LONG2}\n\nНаступний абзац.\n\nще один абзац тексту.\n\nі ще.`;
    expect(txtToBook(enc(wrapped), 'a.txt').chapters[0].body).toContain(`${LONG1} ${LONG2}`);
  });

  it('keeps short lines of a poem with <br/>', () => {
    const poem = 'Раз два три\nчотири п\'ять\nшість сім вісім\n\nІнший абзац.\n\nЩе один.\n\nІ ще.';
    expect(txtToBook(enc(poem), 'p.txt').chapters[0].body).toContain('<br/>');
  });

  it('single chapter without headings gets the book title; escapes markup', () => {
    const book = txtToBook(enc('1 < 2 & 3 > 2\n\nДругий.'), 'Запис.txt');
    expect(book.chapters).toHaveLength(1);
    expect(book.chapters[0].title).toBe('Запис');
    expect(book.chapters[0].body).toContain('1 &lt; 2 &amp; 3 &gt; 2');
  });

  it('heading detection', () => {
    ['Розділ 5', 'ГЛАВА II. Назва', 'Chapter 7', 'Пролог', 'Part One', 'Розділ перший', 'Частина друга'].forEach((h) =>
      expect(looksLikeChapterHeading(h)).toBe(true)
    );
    [
      'Він сказав розділ на частини і пішов додому.',
      'Книга лежала на столі.',
      'Частина тексту загубилась.',
      'Chapter closes here',
      '',
      'x'.repeat(120),
    ].forEach((h) => expect(looksLikeChapterHeading(h)).toBe(false));
  });
});

describe('HTML', () => {
  it('splits by h1, keeps data-URI images, reads title and author', () => {
    const html = `<html lang="uk"><head><title>Моя книга</title><meta name="author" content="Автор"></head><body><div>
      <h1>Один</h1><p>Текст 1</p><h1>Два</h1><p>Текст 2</p><img src="data:image/png;base64,${PNG_B64}"><img src="http://x/y.png"></div></body></html>`;
    const book = htmlToBook(enc(html), 'a.html');
    expect(book.title).toBe('Моя книга');
    expect(book.author).toBe('Автор');
    expect(book.chapters.map((c) => c.title)).toEqual(['Один', 'Два']);
    expect(book.resources).toHaveLength(1);
    expect(book.chapters[1].body).toContain('images/img1.png');
    expect(book.chapters[1].body).not.toContain('http://x/y.png');
    book.chapters.forEach((c) => expect(wellFormed(`<body xmlns="http://www.w3.org/1999/xhtml">${c.body}</body>`)).toBe(true));
  });

  it('a page without headings is one chapter', () => {
    const book = htmlToBook(enc('<html><head><title>T</title></head><body><p>Привіт</p></body></html>'), 'a.html');
    expect(book.chapters).toHaveLength(1);
    expect(book.chapters[0].title).toBe('T');
  });
});

describe('DOCX', () => {
  const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"';
  async function makeDocx(body: string) {
    const zip = new JSZip();
    zip.file('word/document.xml', `<?xml version="1.0"?><w:document ${W}><w:body>${body}</w:body></w:document>`);
    zip.file('word/_rels/document.xml.rels', `<Relationships><Relationship Id="rId5" Type="x" Target="media/image1.png"/></Relationships>`);
    zip.file('word/media/image1.png', png(1));
    zip.file('docProps/core.xml', `<cp:coreProperties xmlns:cp="c" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>Моя повість</dc:title><dc:creator>Автор</dc:creator></cp:coreProperties>`);
    return zip.generateAsync({ type: 'uint8array' });
  }
  const p = (text: string, style = '') => `<w:p>${style ? `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>` : ''}<w:r><w:t xml:space="preserve">${text}</w:t></w:r></w:p>`;

  it('splits by Heading 1, keeps bold/italic, images and metadata', async () => {
    const body =
      p('Розділ перший', 'Heading1') +
      `<w:p><w:r><w:rPr><w:b/></w:rPr><w:t>Жирний</w:t></w:r><w:r><w:rPr><w:i/></w:rPr><w:t xml:space="preserve"> курсив</w:t></w:r></w:p>` +
      `<w:p><w:r><w:drawing><a:graphic><a:graphicData><a:blip r:embed="rId5"/></a:graphicData></a:graphic></w:drawing></w:r></w:p>` +
      p('Розділ другий', 'Heading1') +
      p('Текст другого &amp; кінець.');
    const book = await docxToBook(await makeDocx(body), 'f.docx');
    expect(book.title).toBe('Моя повість');
    expect(book.author).toBe('Автор');
    expect(book.chapters.map((c) => c.title)).toEqual(['Розділ перший', 'Розділ другий']);
    expect(book.chapters[0].body).toContain('<b>Жирний</b>');
    expect(book.chapters[0].body).toContain('<i> курсив</i>');
    expect(book.chapters[0].body).toContain('images/image1.png');
    expect(book.resources).toHaveLength(1);
    expect(book.chapters[1].body).toContain('кінець');
    book.chapters.forEach((c) => expect(wellFormed(`<body xmlns="http://www.w3.org/1999/xhtml">${c.body}</body>`)).toBe(true));
  });

  it('falls back to Heading 2 and to a single chapter', async () => {
    const h2 = await docxToBook(await makeDocx(p('А', 'Heading2') + p('текст') + p('Б', 'Heading2') + p('ще')), 'f.docx');
    expect(h2.chapters.map((c) => c.title)).toEqual(['А', 'Б']);
    const plain = await docxToBook(await makeDocx(p('просто') + p('текст')), 'Файл.docx');
    expect(plain.chapters).toHaveLength(1);
  });

  it('heading levels', () => {
    expect(headingLevelOf('Heading1')).toBe(1);
    expect(headingLevelOf('Heading 2')).toBe(2);
    expect(headingLevelOf('Заголовок3')).toBe(3);
    expect(headingLevelOf('Normal')).toBe(0);
    expect(headingLevelOf('Normal', '0')).toBe(1);
  });

  it('rejects a zip that is not a DOCX', async () => {
    const zip = new JSZip();
    zip.file('a.txt', 'x');
    await expect(docxToBook(await zip.generateAsync({ type: 'uint8array' }), 'f.docx')).rejects.toThrow();
  });
});

describe('CBZ', () => {
  it('orders pages naturally, takes the first as cover, reads ComicInfo', async () => {
    const zip = new JSZip();
    zip.file('page10.png', png(10));
    zip.file('page2.png', png(2));
    zip.file('page1.png', png(1));
    zip.file('ComicInfo.xml', '<ComicInfo><Series>Серія</Series><Title>Том</Title><Writer>Автор</Writer></ComicInfo>');
    const book = await cbzToBook(await zip.generateAsync({ type: 'uint8array' }), 'c.cbz');
    expect(book.title).toBe('Серія. Том');
    expect(book.author).toBe('Автор');
    expect(book.chapters).toHaveLength(3);
    expect(book.resources.map((r) => r.data[8])).toEqual([1, 2, 10]);
    expect(book.cover?.data[8]).toBe(1);
  });

  it('rejects archives without images', async () => {
    const zip = new JSZip();
    zip.file('a.txt', 'x');
    await expect(cbzToBook(await zip.generateAsync({ type: 'uint8array' }), 'c.cbz')).rejects.toThrow();
  });
});

describe('MOBI helpers', () => {
  it('finds a chapter title from a heading or a «Розділ N» line', () => {
    expect(chapterTitleFromXhtml('<h2>Розділ 1</h2><p>text</p>')).toBe('Розділ 1');
    expect(chapterTitleFromXhtml('<p>Розділ 5</p><p>text</p>')).toBe('Розділ 5');
    expect(chapterTitleFromXhtml('<p>Просто довгий текст без заголовка, який триває і триває.</p>')).toBe('');
  });

  it('merges chunks without a heading into the previous chapter', () => {
    const merged = mergeChunksIntoChapters([
      { title: 'Розділ 1', body: '<p>a</p>' },
      { title: '', body: '<p>b</p>' },
      { title: '', body: '   ' },
      { title: 'Розділ 2', body: '<p>c</p>' },
    ]);
    expect(merged.map((c) => c.title)).toEqual(['Розділ 1', 'Розділ 2']);
    expect(merged[0].body).toBe('<p>a</p><p>b</p>');
  });
});

describe('detectFormat', () => {
  it('detects by content', async () => {
    expect(await detectFormat('x.bin', enc('%PDF-1.7 ...'))).toBe('pdf');
    expect(await detectFormat('x.fb2', enc(FB2))).toBe('fb2');
    expect(await detectFormat('x.txt', enc('просто текст'))).toBe('txt');
    expect(await detectFormat('x.html', enc('<!DOCTYPE html><html><body>a</body></html>'))).toBe('html');
    expect(await detectFormat('x.dat', new Uint8Array([1, 2, 3, 4, 5]))).toBeNull();

    const mobi = new Uint8Array(100);
    mobi.set(enc('BOOKMOBI'), 60);
    expect(await detectFormat('x.mobi', mobi)).toBe('mobi');
    expect(await detectFormat('x.azw3', mobi)).toBe('azw3');
  });

  it('detects zip-based formats', async () => {
    const make = async (files: Record<string, string | Uint8Array>) => {
      const z = new JSZip();
      Object.entries(files).forEach(([n, d]) => z.file(n, d));
      return z.generateAsync({ type: 'uint8array' });
    };
    expect(await detectFormat('a.epub', await make({ mimetype: 'application/epub+zip', 'META-INF/container.xml': '<c/>' }))).toBe('epub');
    expect(await detectFormat('a.docx', await make({ 'word/document.xml': '<d/>' }))).toBe('docx');
    expect(await detectFormat('a.fb2.zip', await make({ 'b.fb2': FB2 }))).toBe('fb2zip');
    expect(await detectFormat('a.cbz', await make({ '1.png': png(1), '2.png': png(2) }))).toBe('cbz');
    expect(await detectFormat('a.zip', await make({ 'readme.txt': 'x' }))).toBeNull();
  });
});

describe('EPUB writer', () => {
  it('produces a valid-looking EPUB: mimetype first, cover not in spine, nav and toc', async () => {
    const book = fb2ToBook(enc(FB2), 'x.fb2');
    const zip = await JSZip.loadAsync(await buildEpub(book));

    const names = Object.keys(zip.files);
    expect(names[0]).toBe('mimetype');
    expect(await zip.files['mimetype'].async('string')).toBe('application/epub+zip');
    expect(wellFormed(await zip.files['META-INF/container.xml'].async('string'))).toBe(true);

    const opf = await zip.files['OEBPS/content.opf'].async('string');
    expect(wellFormed(opf)).toBe(true);
    expect(opf).toContain('properties="cover-image"');
    expect(opf).toContain('<meta name="cover" content="cover-image"/>');
    expect(opf).toContain('<dc:title>Учень убивці</dc:title>');
    expect(opf).toContain('<dc:creator>Робін Гобб</dc:creator>');
    // обкладинка не в spine
    const spine = opf.split('<spine')[1];
    expect(spine).not.toContain('cover-image');
    expect(spine.match(/<itemref/g)).toHaveLength(book.chapters.length);

    const nav = await zip.files['OEBPS/nav.xhtml'].async('string');
    expect(wellFormed(nav)).toBe(true);
    expect(nav).toContain('Розділ 1. Історія');
    expect(nav).not.toContain('>Анотація<'); // розділ без назви не потрапляє у зміст

    for (const n of names.filter((x) => /ch\d+\.xhtml$/.test(x))) expect(wellFormed(await zip.files[n].async('string'))).toBe(true);
    expect(names).toContain('OEBPS/images/cover.png');
    expect(names).toContain('OEBPS/images/pic.png');
  });

  it('convertToEpub round-trips and is recognised as EPUB', async () => {
    const converted = await convertToEpub('x.fb2', enc(FB2).buffer as ArrayBuffer);
    expect(converted.format).toBe('fb2');
    expect(converted.title).toBe('Учень убивці');
    expect(await detectFormat('x.epub', new Uint8Array(converted.epub))).toBe('epub');
  });

  it('refuses unknown formats', async () => {
    await expect(convertToEpub('x.dat', new Uint8Array([1, 2, 3]).buffer)).rejects.toThrow();
  });
});
