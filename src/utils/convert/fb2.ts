import JSZip from 'jszip';
import type { BookChapter, BookResource, ConvertedBook } from './types';
import {
  base64ToBytes,
  baseName,
  declaredEncoding,
  decodeText,
  escapeXml,
  extFromMediaType,
  safeResourceName,
  sniffImageType,
  uniqueName,
} from './util';

/* ───────────── допоміжні функції DOM ───────────── */

const ln = (n: Node): string => ((n as Element).localName || n.nodeName || '').toLowerCase();

function kids(el: Element, name?: string): Element[] {
  const out: Element[] = [];
  for (let i = 0; i < el.childNodes.length; i++) {
    const c = el.childNodes[i];
    if (c.nodeType === 1 && (!name || ln(c) === name)) out.push(c as Element);
  }
  return out;
}

const first = (el: Element | null | undefined, name: string): Element | null => (el ? kids(el, name)[0] || null : null);

/** Значення l:href / xlink:href (префікс бувує різний). */
function hrefOf(el: Element): string {
  for (let i = 0; i < el.attributes.length; i++) {
    const a = el.attributes[i];
    if ((a.localName || a.name).toLowerCase() === 'href' || a.name.toLowerCase().endsWith(':href')) return a.value;
  }
  return '';
}

const clean = (s: string) => s.replace(/\s+/g, ' ').trim();

/* ───────────── перетворення вмісту ───────────── */

interface Ctx {
  /** id картинки в FB2 → ім'я файлу в EPUB */
  images: Map<string, string>;
}

function imgTag(e: Element, ctx: Ctx): string {
  const id = hrefOf(e).replace(/^#/, '');
  const name = ctx.images.get(id);
  return name ? `<img src="images/${escapeXml(name)}" alt=""/>` : '';
}

function inline(node: Node, ctx: Ctx): string {
  let out = '';
  node.childNodes.forEach((c) => {
    if (c.nodeType === 3) {
      out += escapeXml(c.textContent || '');
      return;
    }
    if (c.nodeType !== 1) return;
    const e = c as Element;
    switch (ln(e)) {
      case 'strong':
        out += `<b>${inline(e, ctx)}</b>`;
        break;
      case 'emphasis':
        out += `<i>${inline(e, ctx)}</i>`;
        break;
      case 'strikethrough':
        out += `<s>${inline(e, ctx)}</s>`;
        break;
      case 'sub':
        out += `<sub>${inline(e, ctx)}</sub>`;
        break;
      case 'sup':
        out += `<sup>${inline(e, ctx)}</sup>`;
        break;
      case 'code':
        out += `<code>${inline(e, ctx)}</code>`;
        break;
      case 'image':
        out += imgTag(e, ctx);
        break;
      default:
        // a (посилання й примітки), style та невідомі елементи — лише текст
        out += inline(e, ctx);
    }
  });
  return out;
}

const EMPTY_LINE = '<p>&#160;</p>';

function block(el: Element, ctx: Ctx): string {
  switch (ln(el)) {
    case 'p': {
      const t = inline(el, ctx);
      return t.trim() ? `<p>${t}</p>` : '';
    }
    case 'empty-line':
      return EMPTY_LINE;
    case 'subtitle':
      return `<h3>${inline(el, ctx)}</h3>`;
    case 'text-author':
      return `<p style="text-align:right">${inline(el, ctx)}</p>`;
    case 'image':
      return `<div>${imgTag(el, ctx)}</div>`;
    case 'epigraph':
    case 'cite':
    case 'annotation':
      return `<blockquote>${kids(el).map((k) => block(k, ctx)).join('')}</blockquote>`;
    case 'poem': {
      const parts: string[] = [];
      kids(el).forEach((k) => {
        const t = ln(k);
        if (t === 'title') parts.push(`<h3>${titleLines(k).map(escapeXml).join('<br/>')}</h3>`);
        else if (t === 'stanza') {
          kids(k).forEach((v) => parts.push(ln(v) === 'v' ? `<p>${inline(v, ctx)}</p>` : block(v, ctx)));
          parts.push(EMPTY_LINE);
        } else parts.push(block(k, ctx));
      });
      return `<blockquote>${parts.join('')}</blockquote>`;
    }
    case 'table': {
      const rows: string[] = [];
      Array.from(el.getElementsByTagName('tr')).forEach((tr) => {
        const cells = kids(tr).map((c) => clean(inline(c, ctx).replace(/<[^>]+>/g, '')));
        if (cells.some(Boolean)) rows.push(`<p>${cells.join(' | ')}</p>`);
      });
      return rows.join('');
    }
    case 'title':
    case 'section':
      return '';
    default:
      return '';
  }
}

/** Рядки заголовка: кожен <p> всередині <title> — окремий рядок. */
function titleLines(titleEl: Element): string[] {
  const lines = kids(titleEl, 'p').map((p) => clean(p.textContent || '')).filter(Boolean);
  if (lines.length === 0) {
    const t = clean(titleEl.textContent || '');
    if (t) lines.push(t);
  }
  return lines;
}

/* ───────────── розділи ───────────── */

function heading(level: number, lines: string[]): string {
  if (lines.length === 0) return '';
  return `<h${level}>${lines.map(escapeXml).join('<br/>')}</h${level}>`;
}

function collectChapters(section: Element, depth: number, ctx: Ctx, out: BookChapter[]): void {
  const titleEl = first(section, 'title');
  const lines = titleEl ? titleLines(titleEl) : [];
  const title = lines.join('. ');
  const subSections = kids(section, 'section');
  const own = kids(section).filter((k) => ln(k) !== 'title' && ln(k) !== 'section');
  const ownHtml = own.map((k) => block(k, ctx)).join('');
  const head = heading(Math.min(depth + 1, 3), lines);

  if (subSections.length === 0) {
    const body = head + ownHtml;
    if (!title && out.length > 0) {
      // розділ без назви — це продовження попереднього
      out[out.length - 1].body += ownHtml;
    } else if (body.trim()) {
      out.push({ title, body });
    }
    return;
  }

  // «Частина» з вкладеними розділами: власний вміст (назва, епіграф) — окремою сторінкою
  if (title || ownHtml.trim()) out.push({ title, body: head + ownHtml });
  subSections.forEach((s) => collectChapters(s, depth + 1, ctx, out));
}

/* ───────────── метадані й ресурси ───────────── */

function authorName(a: Element): string {
  const parts = ['first-name', 'middle-name', 'last-name'].map((n) => clean(first(a, n)?.textContent || '')).filter(Boolean);
  if (parts.length) return parts.join(' ');
  return clean(first(a, 'nickname')?.textContent || '');
}

function readBinaries(doc: Document): { resources: BookResource[]; byId: Map<string, string> } {
  const resources: BookResource[] = [];
  const byId = new Map<string, string>();
  const used = new Set<string>();
  Array.from(doc.getElementsByTagName('binary')).forEach((b, i) => {
    const id = b.getAttribute('id') || '';
    const declared = b.getAttribute('content-type') || '';
    if (!id || !/image|octet/i.test(declared || 'image')) return;
    let data: Uint8Array;
    try {
      data = base64ToBytes(b.textContent || '');
    } catch {
      return;
    }
    const type = sniffImageType(data);
    if (!type) return; // не картинка
    const name = uniqueName(safeResourceName(id, `img${i + 1}`, extFromMediaType(type)), used);
    resources.push({ name, mediaType: type, data });
    byId.set(id, name);
  });
  return { resources, byId };
}

/** Назви службових розділів, які додаємо самі, — мовою книжки. */
export function sectionLabels(language: string): { annotation: string; notes: string } {
  if (/^uk/i.test(language)) return { annotation: 'Анотація', notes: 'Примітки' };
  if (/^ru/i.test(language)) return { annotation: 'Аннотация', notes: 'Примечания' };
  return { annotation: 'Annotation', notes: 'Notes' };
}

/** FB2 (XML) → книжка. */
export function fb2ToBook(bytes: Uint8Array, fileName = 'book.fb2'): ConvertedBook {
  // Частина FB2 у світі має дрібні помилки розмітки: голий «&», HTML-сутності на кшталт &nbsp;.
  // Виправляємо їх, інакше суворий XML-парсер відкине весь файл.
  const xml = decodeText(bytes, declaredEncoding(bytes))
    .replace(/&nbsp;/g, ' ')
    .replace(/&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);)/g, '&amp;');
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length > 0 || !doc.documentElement) {
    throw new Error('FB2: файл не є коректним XML');
  }

  const info = first(first(doc.documentElement, 'description'), 'title-info');
  const title = clean(first(info, 'book-title')?.textContent || '') || baseName(fileName);
  const author =
    kids(info || doc.documentElement, 'author')
      .map(authorName)
      .filter(Boolean)
      .join(', ') || '';
  const language = clean(first(info, 'lang')?.textContent || '') || 'uk';

  const { resources, byId } = readBinaries(doc);
  const ctx: Ctx = { images: byId };

  const coverImg = first(first(info, 'coverpage'), 'image');
  const coverId = coverImg ? hrefOf(coverImg).replace(/^#/, '') : '';
  const coverName = coverId ? byId.get(coverId) : undefined;
  const cover = coverName ? resources.find((r) => r.name === coverName) : undefined;

  const chapters: BookChapter[] = [];
  const labels = sectionLabels(language);

  const annotation = first(info, 'annotation');
  if (annotation) {
    const html = kids(annotation).map((k) => block(k, ctx)).join('');
    if (html.trim()) chapters.push({ title: '', body: `<h2>${escapeXml(labels.annotation)}</h2>${html}` });
  }

  const bodies = kids(doc.documentElement, 'body');
  const isNotes = (b: Element) => /note/i.test(b.getAttribute('name') || '');
  const mainBodies = bodies.filter((b) => !isNotes(b));
  (mainBodies.length ? mainBodies : bodies.slice(0, 1)).forEach((b) => {
    const sections = kids(b, 'section');
    if (sections.length === 0) {
      const html = kids(b).map((k) => block(k, ctx)).join('');
      if (html.trim()) chapters.push({ title: '', body: html });
    } else {
      // епіграф і картинка на рівні body — перед першим розділом
      const lead = kids(b)
        .filter((k) => ln(k) !== 'title' && ln(k) !== 'section' && ln(k) !== 'image')
        .map((k) => block(k, ctx))
        .join('');
      if (lead.trim()) chapters.push({ title: '', body: lead });
      sections.forEach((s) => collectChapters(s, 0, ctx, chapters));
    }
  });

  // Примітки — одним розділом наприкінці
  const notes = bodies.filter(isNotes);
  const noteHtml: string[] = [];
  notes.forEach((nb) => {
    Array.from(nb.getElementsByTagName('section')).forEach((s) => {
      const label = clean(first(s, 'title')?.textContent || '');
      const text = kids(s, 'p')
        .map((p) => inline(p, ctx))
        .join(' ');
      if (text.trim()) noteHtml.push(`<p>${label ? `${escapeXml(label)} ` : ''}${text}</p>`);
    });
  });
  if (noteHtml.length) chapters.push({ title: labels.notes, body: `<h1>${escapeXml(labels.notes)}</h1>${noteHtml.join('')}` });

  return { title, author, language, cover, chapters, resources };
}

/** `.fb2.zip` (або будь-який zip з одним .fb2) → книжка. */
export async function fb2ZipToBook(bytes: Uint8Array, fileName = 'book.fb2.zip'): Promise<ConvertedBook> {
  const zip = await JSZip.loadAsync(bytes);
  const entry = Object.keys(zip.files).find((n) => /\.fb2$/i.test(n) && !zip.files[n].dir);
  if (!entry) throw new Error('У zip немає файлу .fb2');
  const inner = await zip.files[entry].async('uint8array');
  return fb2ToBook(inner, baseName(fileName) || entry);
}
