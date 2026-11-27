import JSZip from 'jszip';
import type { BookChapter, ConvertedBook } from './types';
import { escapeXml } from './util';

const NS_XHTML = 'http://www.w3.org/1999/xhtml';

const STYLE_CSS = `body { font-family: serif; line-height: 1.4; }
h1, h2, h3 { text-align: center; }
p { margin: 0; text-indent: 1.5em; }
blockquote { margin: 1em 2em; }
img { max-width: 100%; }
`;

function chapterFile(i: number): string {
  return `ch${String(i + 1).padStart(4, '0')}.xhtml`;
}

function chapterXhtml(book: ConvertedBook, chapter: BookChapter): string {
  const lang = escapeXml(book.language || 'uk');
  return `<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html>
<html xmlns="${NS_XHTML}" xml:lang="${lang}" lang="${lang}">
<head>
<meta charset="utf-8"/>
<title>${escapeXml(chapter.title || book.title)}</title>
<link rel="stylesheet" type="text/css" href="style.css"/>
</head>
<body>
${chapter.body}
</body>
</html>
`;
}

/** Записи змісту: розділи з назвою (без назви лишаються лише в тексті). */
function tocEntries(chapters: BookChapter[]): { title: string; file: string }[] {
  const out: { title: string; file: string }[] = [];
  chapters.forEach((c, i) => {
    if (c.title.trim()) out.push({ title: c.title.trim(), file: chapterFile(i) });
  });
  if (out.length === 0 && chapters.length > 0) out.push({ title: 'Текст', file: chapterFile(0) });
  return out;
}

/**
 * Збирає EPUB 3 з ConvertedBook. Обкладинка лежить у маніфесті (cover-image), але не в spine, тож у самій книзі
 * її немає: вона потрібна лише для полиці.
 */
export async function buildEpub(book: ConvertedBook): Promise<ArrayBuffer> {
  const zip = new JSZip();
  zip.file('mimetype', 'application/epub+zip', { compression: 'STORE' });
  zip.file(
    'META-INF/container.xml',
    `<?xml version="1.0" encoding="utf-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
<rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles>
</container>
`
  );

  const chapters = book.chapters.length > 0 ? book.chapters : [{ title: book.title, body: '<p></p>' }];
  const toc = tocEntries(chapters);
  const uid = `urn:uuid:ovid-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  const lang = escapeXml(book.language || 'uk');

  // ресурси: унікальні за ім'ям
  const resources = [...book.resources];
  if (book.cover && !resources.some((r) => r.name === book.cover!.name)) resources.push(book.cover);

  chapters.forEach((c, i) => zip.file(`OEBPS/${chapterFile(i)}`, chapterXhtml(book, c)));
  resources.forEach((r) => zip.file(`OEBPS/images/${r.name}`, r.data));
  zip.file('OEBPS/style.css', STYLE_CSS);

  zip.file(
    'OEBPS/nav.xhtml',
    `<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html>
<html xmlns="${NS_XHTML}" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="${lang}" lang="${lang}">
<head><meta charset="utf-8"/><title>${escapeXml(book.title)}</title></head>
<body>
<nav epub:type="toc" id="toc"><ol>
${toc.map((t) => `<li><a href="${t.file}">${escapeXml(t.title)}</a></li>`).join('\n')}
</ol></nav>
</body>
</html>
`
  );

  zip.file(
    'OEBPS/toc.ncx',
    `<?xml version="1.0" encoding="utf-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">
<head><meta name="dtb:uid" content="${escapeXml(uid)}"/></head>
<docTitle><text>${escapeXml(book.title)}</text></docTitle>
<navMap>
${toc
  .map(
    (t, i) =>
      `<navPoint id="np${i + 1}" playOrder="${i + 1}"><navLabel><text>${escapeXml(t.title)}</text></navLabel><content src="${t.file}"/></navPoint>`
  )
  .join('\n')}
</navMap>
</ncx>
`
  );

  const manifest = [
    `<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>`,
    `<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>`,
    `<item id="css" href="style.css" media-type="text/css"/>`,
    ...chapters.map((_, i) => `<item id="c${i + 1}" href="${chapterFile(i)}" media-type="application/xhtml+xml"/>`),
    ...resources.map((r, i) => {
      const isCover = book.cover && r.name === book.cover.name;
      return `<item id="${isCover ? 'cover-image' : `img${i + 1}`}" href="images/${escapeXml(r.name)}" media-type="${escapeXml(r.mediaType)}"${isCover ? ' properties="cover-image"' : ''}/>`;
    }),
  ];

  zip.file(
    'OEBPS/content.opf',
    `<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="bookid">
<metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
<dc:identifier id="bookid">${escapeXml(uid)}</dc:identifier>
<dc:title>${escapeXml(book.title)}</dc:title>
<dc:creator>${escapeXml(book.author)}</dc:creator>
<dc:language>${lang}</dc:language>
<meta property="dcterms:modified">${new Date().toISOString().replace(/\.\d+Z$/, 'Z')}</meta>
${book.cover ? '<meta name="cover" content="cover-image"/>' : ''}
</metadata>
<manifest>
${manifest.join('\n')}
</manifest>
<spine toc="ncx">
${chapters.map((_, i) => `<itemref idref="c${i + 1}"/>`).join('\n')}
</spine>
</package>
`
  );

  return zip.generateAsync({ type: 'arraybuffer', compression: 'DEFLATE', compressionOptions: { level: 6 }, mimeType: 'application/epub+zip' });
}
