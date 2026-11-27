import JSZip from 'jszip';
import type { BookChapter, BookResource, ConvertedBook } from './types';
import { baseName, escapeXml, safeResourceName, sniffImageType, extFromMediaType, uniqueName } from './util';

const W = '*'; // будь-який простір імен: у документах Word префікс «w» стабільний, але не гарантований

function named(el: Element | Document, local: string): Element[] {
  return Array.from(el.getElementsByTagNameNS(W, local));
}

function childrenNamed(el: Element, local: string): Element[] {
  return Array.from(el.children).filter((c) => (c.localName || '').toLowerCase() === local.toLowerCase());
}

/** Значення атрибута w:val (простір імен може бути будь-яким). */
function valOf(el: Element | null | undefined): string {
  if (!el) return '';
  for (let i = 0; i < el.attributes.length; i++) {
    const a = el.attributes[i];
    if ((a.localName || a.name).toLowerCase() === 'val') return a.value;
  }
  return '';
}

function attrByLocal(el: Element, local: string): string {
  for (let i = 0; i < el.attributes.length; i++) {
    const a = el.attributes[i];
    if ((a.localName || a.name).toLowerCase() === local.toLowerCase()) return a.value;
  }
  return '';
}

const isOn = (el: Element | null | undefined) => !!el && !/^(0|false|off)$/i.test(valOf(el) || '1');

/** Рівень заголовка зі стилю абзацу: Heading1 / «Заголовок 2» / Title; 0 — звичайний абзац. */
export function headingLevelOf(styleId: string, outlineLevel?: string): number {
  const s = styleId.replace(/\s+/g, '').toLowerCase();
  const m = s.match(/^(?:heading|заголовок|заголовок|überschrift|titre)(\d)$/);
  if (m) return Math.min(3, Math.max(1, parseInt(m[1], 10)));
  if (s === 'title' || s === 'назва' || s === 'заголовок') return 1;
  if (outlineLevel !== undefined && outlineLevel !== '' && /^\d$/.test(outlineLevel)) return Math.min(3, parseInt(outlineLevel, 10) + 1);
  return 0;
}

interface Ctx {
  rels: Map<string, string>;
  zip: JSZip;
  resources: BookResource[];
  used: Set<string>;
  imageByRel: Map<string, string>;
}

async function imageFor(relId: string, ctx: Ctx): Promise<string> {
  const cached = ctx.imageByRel.get(relId);
  if (cached) return `<img src="images/${escapeXml(cached)}" alt=""/>`;
  const target = ctx.rels.get(relId);
  if (!target) return '';
  const path = `word/${target.replace(/^\.?\//, '')}`.replace(/word\/\.\.\//, '');
  const file = ctx.zip.files[path] || ctx.zip.files[target.replace(/^\//, '')];
  if (!file) return '';
  const data = await file.async('uint8array');
  const type = sniffImageType(data);
  if (!type) return ''; // емf/wmf та інше не показуємо
  const name = uniqueName(safeResourceName(path.split('/').pop() || '', `img${ctx.resources.length + 1}`, extFromMediaType(type)), ctx.used);
  ctx.resources.push({ name, mediaType: type, data });
  ctx.imageByRel.set(relId, name);
  return `<img src="images/${escapeXml(name)}" alt=""/>`;
}

async function runHtml(r: Element, ctx: Ctx): Promise<string> {
  const rPr = childrenNamed(r, 'rPr')[0];
  const bold = isOn(rPr && childrenNamed(rPr, 'b')[0]);
  const italic = isOn(rPr && childrenNamed(rPr, 'i')[0]);

  let inner = '';
  for (const c of Array.from(r.children)) {
    const t = (c.localName || '').toLowerCase();
    if (t === 't') inner += escapeXml(c.textContent || '');
    else if (t === 'tab') inner += ' ';
    else if (t === 'br') {
      if (attrByLocal(c, 'type') !== 'page') inner += '<br/>';
    } else if (t === 'drawing' || t === 'pict') {
      for (const blip of named(c, 'blip')) {
        const id = attrByLocal(blip, 'embed');
        if (id) inner += await imageFor(id, ctx);
      }
    }
  }
  if (!inner) return '';
  if (italic) inner = `<i>${inner}</i>`;
  if (bold) inner = `<b>${inner}</b>`;
  return inner;
}

async function inlineHtml(p: Element, ctx: Ctx): Promise<string> {
  let out = '';
  for (const c of Array.from(p.children)) {
    const t = (c.localName || '').toLowerCase();
    if (t === 'r') out += await runHtml(c, ctx);
    else if (t === 'ppr') continue;
    else out += await inlineHtml(c, ctx); // hyperlink, ins, smartTag, sdt…
  }
  return out;
}

interface Item {
  level: number;
  html: string;
  text: string;
}

async function paragraph(p: Element, ctx: Ctx): Promise<Item | null> {
  const pPr = childrenNamed(p, 'pPr')[0];
  const style = valOf(pPr && childrenNamed(pPr, 'pStyle')[0]);
  const outline = valOf(pPr && childrenNamed(pPr, 'outlineLvl')[0]);
  const level = headingLevelOf(style, outline || undefined);
  let html = await inlineHtml(p, ctx);
  const text = html
    .replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .trim();
  if (!html.trim()) return null;
  if (level === 0 && pPr && childrenNamed(pPr, 'numPr')[0]) html = `• ${html}`;
  return { level, html: level ? `<h${level}>${html}</h${level}>` : `<p>${html}</p>`, text };
}

/** DOCX → книжка: розділи за заголовками 1-го рівня (або 2-го, якщо першого немає), картинки з word/media. */
export async function docxToBook(bytes: Uint8Array, fileName = 'book.docx'): Promise<ConvertedBook> {
  const zip = await JSZip.loadAsync(bytes);
  const docFile = zip.files['word/document.xml'];
  if (!docFile) throw new Error('DOCX: немає word/document.xml');

  const doc = new DOMParser().parseFromString(await docFile.async('string'), 'application/xml');
  if (doc.getElementsByTagName('parsererror').length) throw new Error('DOCX: пошкоджений document.xml');

  const rels = new Map<string, string>();
  const relFile = zip.files['word/_rels/document.xml.rels'];
  if (relFile) {
    const relDoc = new DOMParser().parseFromString(await relFile.async('string'), 'application/xml');
    Array.from(relDoc.getElementsByTagName('Relationship')).forEach((r) => {
      const id = r.getAttribute('Id');
      const target = r.getAttribute('Target');
      if (id && target) rels.set(id, target);
    });
  }

  const ctx: Ctx = { rels, zip, resources: [], used: new Set(), imageByRel: new Map() };

  // метадані
  let title = '';
  let author = '';
  const core = zip.files['docProps/core.xml'];
  if (core) {
    const c = new DOMParser().parseFromString(await core.async('string'), 'application/xml');
    title = (c.getElementsByTagNameNS('*', 'title')[0]?.textContent || '').trim();
    author = (c.getElementsByTagNameNS('*', 'creator')[0]?.textContent || '').trim();
  }

  // вміст
  const body = named(doc, 'body')[0];
  const items: Item[] = [];
  if (body) {
    for (const el of Array.from(body.children)) {
      const t = (el.localName || '').toLowerCase();
      if (t === 'p') {
        const it = await paragraph(el, ctx);
        if (it) items.push(it);
      } else if (t === 'tbl') {
        for (const tr of named(el, 'tr')) {
          const cells: string[] = [];
          for (const tc of childrenNamed(tr, 'tc')) {
            const parts: string[] = [];
            for (const cp of childrenNamed(tc, 'p')) parts.push((await inlineHtml(cp, ctx)).trim());
            cells.push(parts.filter(Boolean).join(' '));
          }
          const html = cells.filter(Boolean).join(' | ');
          if (html) items.push({ level: 0, html: `<p>${html}</p>`, text: html.replace(/<[^>]+>/g, '') });
        }
      }
    }
  }

  const hasH1 = items.some((i) => i.level === 1);
  const splitLevel = hasH1 ? 1 : items.some((i) => i.level === 2) ? 2 : 0;
  // без метаданих назва — з імені файлу (перший заголовок зазвичай уже назва розділу, а не книжки)
  if (!title) title = baseName(fileName);

  const chapters: BookChapter[] = [];
  let current: { title: string; html: string[] } | null = null;
  const push = () => {
    if (current && current.html.length) chapters.push({ title: current.title, body: current.html.join('') });
  };
  for (const it of items) {
    if (splitLevel && it.level === splitLevel) {
      push();
      current = { title: it.text, html: [it.html] };
    } else {
      if (!current) current = { title: '', html: [] };
      current.html.push(it.html);
    }
  }
  push();

  if (chapters.length === 1 && !chapters[0].title) chapters[0].title = title;
  if (chapters.length === 0) chapters.push({ title, body: '<p></p>' });

  return { title, author, language: 'uk', chapters, resources: ctx.resources };
}
