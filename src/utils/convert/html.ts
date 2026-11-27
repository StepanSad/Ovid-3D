import type { BookChapter, BookResource, ConvertedBook } from './types';
import {
  base64ToBytes,
  baseName,
  declaredEncoding,
  decodeText,
  escapeXml,
  extFromMediaType,
  htmlToXhtmlBody,
  sniffImageType,
  uniqueName,
} from './util';

const clean = (s: string) => s.replace(/\s+/g, ' ').trim();

/** Розгортає обгортки <div>/<article>/<main> з єдиним дочірнім елементом, щоб розрізати документ за заголовками. */
function unwrap(body: Element): Element {
  let el = body;
  for (let i = 0; i < 6; i++) {
    const kids = Array.from(el.children);
    if (kids.length === 1 && /^(div|article|main|section|center)$/i.test(kids[0].tagName)) el = kids[0];
    else break;
  }
  return el;
}

/** HTML-файл → книжка: розділи за <h1> (або <h2>), картинки лише data:-URI (відносних файлів немає). */
export function htmlToBook(bytes: Uint8Array, fileName = 'book.html'): ConvertedBook {
  const html = decodeText(bytes, declaredEncoding(bytes));
  const doc = new DOMParser().parseFromString(html, 'text/html');

  const metaAuthor = doc.querySelector('meta[name="author"]')?.getAttribute('content') || '';
  const title = clean(doc.querySelector('title')?.textContent || '') || clean(doc.querySelector('h1')?.textContent || '') || baseName(fileName);
  const language = (doc.documentElement.getAttribute('lang') || 'uk').split('-')[0] || 'uk';

  const resources: BookResource[] = [];
  const used = new Set<string>();
  const seen = new Map<string, string>();
  const resolveSrc = (src: string): string | null => {
    const m = src.match(/^data:(image\/[a-z0-9.+-]+);base64,(.+)$/is);
    if (!m) return null;
    const cached = seen.get(src);
    if (cached) return cached;
    let data: Uint8Array;
    try {
      data = base64ToBytes(m[2]);
    } catch {
      return null;
    }
    const type = sniffImageType(data) || m[1];
    const name = uniqueName(`img${resources.length + 1}.${extFromMediaType(type)}`, used);
    resources.push({ name, mediaType: type, data });
    const ref = `images/${name}`;
    seen.set(src, ref);
    return ref;
  };

  const root = unwrap(doc.body);
  const level = root.querySelectorAll(':scope > h1').length >= 2 ? 'h1' : root.querySelectorAll(':scope > h2').length >= 2 ? 'h2' : '';

  const groups: { title: string; nodes: Element[] }[] = [{ title: '', nodes: [] }];
  Array.from(root.children).forEach((child) => {
    if (level && child.tagName.toLowerCase() === level) groups.push({ title: clean(child.textContent || ''), nodes: [child] });
    else groups[groups.length - 1].nodes.push(child);
  });

  const toBody = (nodes: Element[]) => htmlToXhtmlBody(nodes.map((n) => n.outerHTML).join(''), resolveSrc);

  const chapters: BookChapter[] = groups
    .map((g) => ({ title: g.title, body: toBody(g.nodes) }))
    .filter((c) => c.body.replace(/<[^>]+>/g, '').trim() || /<img\b/.test(c.body));

  if (chapters.length === 1 && !chapters[0].title) chapters[0].title = title;
  if (chapters.length === 0) chapters.push({ title, body: `<p>${escapeXml(clean(doc.body.textContent || ''))}</p>` });

  return { title, author: clean(metaAuthor), language, chapters, resources };
}
