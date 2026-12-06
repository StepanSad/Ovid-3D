import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf';
import type { PDFDocumentProxy } from 'pdfjs-dist/types/src/display/api';
import type { RenderBookPage, TocItem } from '../../db';
import { LAYOUT_VERSION, PAGE_FRAME } from './useBookPages';
import { Box, fitBoxToAspect, globalContentBox, padBox, unionBox } from './pdfCrop';
import {
  RawTocEntry,
  buildPageSequence,
  contentsCandidates,
  detectContentsPages,
  mergeSamePageEntries,
  pdfToBookIndex,
} from './pdfContents';

/** Перша сторінка PDF — обкладинка: вона вже на корінці/обкладинці книги, у самій книзі її немає. */
const COVER_PAGES = 1;
/** Відступ від тексту до краю аркуша, у частках сторінки */
// Знизу поле найбільше, як у друкованій книжці: останній рядок не має «липнути» до краю паперу.
// (Підгонка під пропорції аркуша розширює рамку вшир, тож боків вистачає і з малим відступом.)
const MARGIN_X = 0.03;
const MARGIN_TOP = 0.045;
const MARGIN_BOTTOM = 0.07;
/** Висота зображення сторінки в пікселях (з запасом, щоб текст лишався чітким при наближенні) */
// Не більше: усі сторінки книги лежать у пам'яті й в одному записі IndexedDB (сотні сторінок).
const OUTPUT_HEIGHT = Math.round(PAGE_FRAME.canvasHeight * 1.5);
const JPEG_QUALITY = 0.8;
const SHEET_ASPECT = PAGE_FRAME.canvasWidth / PAGE_FRAME.canvasHeight;

// Воркер лежить у public/ (скопійований з node_modules/pdfjs-dist/legacy/build — версії мають збігатися).
// PUBLIC_URL: '' у dev-сервері, '.' у зібраному Electron (homepage "./").
pdfjsLib.GlobalWorkerOptions.workerSrc = `${process.env.PUBLIC_URL || ''}/pdf.worker.min.js`;

/** pdf.js передає буфер у воркер і «від'єднує» його — даємо копію, щоб не зіпсувати fileData у БД. */
function openPdf(buffer: ArrayBuffer): Promise<PDFDocumentProxy> {
  // isEvalSupported: false — pdf.js не збирає шрифти через eval: підготовлений PDF не виконає свій код (CVE-2024-4367)
  return pdfjsLib.getDocument({ data: new Uint8Array(buffer.slice(0)), isEvalSupported: false }).promise as Promise<PDFDocumentProxy>;
}

async function renderPageToDataUrl(
  pdf: PDFDocumentProxy,
  pageNumber: number,
  targetHeight: number,
  quality: number
): Promise<{ dataUrl: string; width: number; height: number }> {
  const page = await pdf.getPage(pageNumber);
  const base = page.getViewport({ scale: 1 });
  const viewport = page.getViewport({ scale: targetHeight / base.height });
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(viewport.width);
  canvas.height = Math.round(viewport.height);
  const ctx = canvas.getContext('2d')!;
  // JPEG без прозорості: підкладаємо білий, інакше прозорі PDF стануть чорними
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvasContext: ctx, viewport }).promise;
  const dataUrl = canvas.toDataURL('image/jpeg', quality);
  page.cleanup();
  canvas.width = canvas.height = 0;
  return { dataUrl, width: viewport.width, height: viewport.height };
}

export interface PdfMeta {
  title?: string;
  author?: string;
  pageCount: number;
  coverDataUrl?: string;
}

/** Назва/автор з метаданих PDF і перша сторінка як обкладинка. */
export async function readPdfMeta(buffer: ArrayBuffer): Promise<PdfMeta> {
  const pdf = await openPdf(buffer);
  try {
    let title: string | undefined;
    let author: string | undefined;
    try {
      const meta = await pdf.getMetadata();
      const info = (meta?.info || {}) as Record<string, any>;
      title = (meta?.metadata?.get('dc:title') || info.Title || '').toString().trim() || undefined;
      author = (meta?.metadata?.get('dc:creator') || info.Author || '').toString().trim() || undefined;
    } catch {
      /* метаданих може не бути */
    }
    let coverDataUrl: string | undefined;
    try {
      coverDataUrl = (await renderPageToDataUrl(pdf, 1, 900, 0.85)).dataUrl;
    } catch (e) {
      console.warn('Не вдалося намалювати обкладинку PDF:', e);
    }
    return { title, author, pageCount: pdf.numPages, coverDataUrl };
  } finally {
    pdf.destroy();
  }
}

/** Текст сторінки по рядках (зверху вниз): елементи з близьким y зливаються в один рядок. */
async function readPageLines(pdf: PDFDocumentProxy, pageNumber: number): Promise<string[]> {
  const page = await pdf.getPage(pageNumber);
  try {
    const content = await page.getTextContent();
    const items = (content.items as any[])
      .filter((it) => typeof it.str === 'string' && it.str.trim())
      .map((it) => ({ s: it.str as string, x: it.transform[4] as number, y: it.transform[5] as number }))
      .sort((a, b) => b.y - a.y || a.x - b.x);
    const rows: { y: number; parts: { s: string; x: number }[] }[] = [];
    for (const it of items) {
      const row = rows[rows.length - 1];
      if (row && Math.abs(row.y - it.y) < 4) row.parts.push({ s: it.s, x: it.x });
      else rows.push({ y: it.y, parts: [{ s: it.s, x: it.x }] });
    }
    return rows.map((r) => r.parts.sort((a, b) => a.x - b.x).map((p) => p.s).join(' ').replace(/\s+/g, ' ').trim());
  } finally {
    page.cleanup();
  }
}

/**
 * Зміст із закладок PDF (outline) з номерами сторінок книги.
 * `bookIndex[pdfIndex]` — індекс сторінки книги; закладки на прибрані сторінки змісту пропускаємо.
 */
async function readPdfToc(pdf: PDFDocumentProxy, bookIndex: number[], removed: Set<number>): Promise<TocItem[]> {
  const outline = await pdf.getOutline().catch(() => null);
  if (!outline) return [];
  const raw: RawTocEntry[] = [];
  const walk = async (items: any[], depth: number) => {
    for (const item of items) {
      try {
        const dest = typeof item.dest === 'string' ? await pdf.getDestination(item.dest) : item.dest;
        if (Array.isArray(dest) && dest[0]) {
          const pdfIndex = typeof dest[0] === 'number' ? dest[0] : await pdf.getPageIndex(dest[0]);
          // закладка, що вела на прибрану сторінку змісту, зникає (вкладені закладки лишаються)
          if (!removed.has(pdfIndex + 1)) {
            raw.push({ title: (item.title || '').trim(), depth, pageIndex: bookIndex[pdfIndex] ?? pdfIndex });
          }
        }
      } catch {
        /* бита закладка — пропускаємо */
      }
      if (item.items?.length && depth < 2) await walk(item.items, depth + 1);
    }
  };
  await walk(outline, 0);
  // «Розділ 1» + «Народження в могилі» на одній сторінці — це один розділ, а не два записи
  return mergeSamePageEntries(raw).map((e, i) => ({
    id: `pdf-toc-${i}`,
    label: `${e.depth > 0 ? '  '.repeat(e.depth) : ''}${e.title}`,
    href: `#page=${e.pageIndex + 1}`,
    spineIndex: e.pageIndex,
    pageNumber: e.pageIndex + 1,
  }));
}

/** Межі вмісту сторінки (у частках), знайдені на малому рендері; null — сторінка порожня. */
async function measureContentBox(pdf: PDFDocumentProxy, pageNumber: number): Promise<Box | null> {
  const page = await pdf.getPage(pageNumber);
  const base = page.getViewport({ scale: 1 });
  const viewport = page.getViewport({ scale: 520 / base.height });
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(viewport.width);
  canvas.height = Math.round(viewport.height);
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvasContext: ctx, viewport }).promise;
  const w = canvas.width;
  const h = canvas.height;
  const { data } = ctx.getImageData(0, 0, w, h);
  let minX = w;
  let minY = h;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      if (data[i] < 235 || data[i + 1] < 235 || data[i + 2] < 235) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  page.cleanup();
  canvas.width = canvas.height = 0;
  if (maxX < 0) return null;
  return { x0: minX / w, y0: minY / h, x1: (maxX + 1) / w, y1: (maxY + 1) / h };
}

/** Малює лише потрібну частину сторінки (box) на повну висоту аркуша. */
async function renderCropped(
  pdf: PDFDocumentProxy,
  pageNumber: number,
  box: Box
): Promise<{ dataUrl: string; ratio: number }> {
  const page = await pdf.getPage(pageNumber);
  const base = page.getViewport({ scale: 1 });
  const fitted = fitBoxToAspect(box, base.width, base.height, SHEET_ASPECT);
  const cropH = (fitted.y1 - fitted.y0) * base.height;
  const scale = OUTPUT_HEIGHT / cropH;
  const viewport = page.getViewport({ scale });
  const canvas = document.createElement('canvas');
  canvas.width = Math.round((fitted.x1 - fitted.x0) * base.width * scale);
  canvas.height = OUTPUT_HEIGHT;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({
    canvasContext: ctx,
    viewport,
    transform: [1, 0, 0, 1, -fitted.x0 * base.width * scale, -fitted.y0 * base.height * scale],
  }).promise;
  const dataUrl = canvas.toDataURL('image/jpeg', JPEG_QUALITY);
  const ratio = canvas.width / canvas.height;
  page.cleanup();
  canvas.width = canvas.height = 0;
  return { dataUrl, ratio };
}

/**
 * Сторінки PDF → сторінки 3D-книги. Обкладинку (перша сторінка) пропускаємо. Білі поля з PDF обрізаємо
 * однаково для всього документа (за типовими межами тексту), тож текст не «стрибає» між сторінками,
 * а сторінка з ілюстрацією на весь аркуш лише розширює рамку для себе й не обрізається.
 * Кожна сторінка — одне зображення на весь аркуш, без колонтитула й номера від програми.
 */
export async function parseFullPdf(
  buffer: ArrayBuffer,
  onProgress?: (pct: number) => void
): Promise<{ pages: RenderBookPage[]; toc: TocItem[]; pageCount: number }> {
  const pdf = await openPdf(buffer);
  try {
    const total = pdf.numPages;
    // Односторінковий PDF лишаємо як є
    const skip = total > COVER_PAGES ? COVER_PAGES : 0;

    // Власний зміст PDF прибираємо: у застосунку є свій (з закладок). Шукаємо на початку й у кінці книги.
    const candidates = skip + 1 <= total ? contentsCandidates(skip + 1, total) : [];
    const candidateLines: { n: number; lines: string[] }[] = [];
    for (const n of candidates) {
      candidateLines.push({ n, lines: await readPageLines(pdf, n).catch(() => []) });
    }
    const contents = total > 2 ? detectContentsPages(candidateLines) : new Set<number>();

    // Послідовність сторінок книги: порожня замість обкладинки, порожня при непарному шматку змісту
    const seq = buildPageSequence(total, skip, contents);
    const real = seq.filter((n): n is number => n !== null);
    const count = Math.max(1, real.length);

    // Прохід 1: межі вмісту кожної сторінки (малий рендер — швидко)
    const own = new Map<number, Box | null>();
    for (let i = 0; i < real.length; i++) {
      own.set(real[i], await measureContentBox(pdf, real[i]).catch(() => null));
      onProgress?.(Math.round(((i + 1) / count) * 20));
    }
    const typical = globalContentBox(Array.from(own.values()).filter((b): b is Box => !!b));
    const pad = (b: Box) => padBox(b, MARGIN_X, MARGIN_TOP, MARGIN_BOTTOM);
    const globalBox = typical ? pad(typical) : { x0: 0, y0: 0, x1: 1, y1: 1 };

    // Прохід 2: малюємо сторінки з обрізанням (порожні місця послідовності — порожні сторінки)
    const pages: RenderBookPage[] = [];
    let done = 0;
    for (const n of seq) {
      if (n === null) {
        pages.push({ items: [], v: LAYOUT_VERSION } as RenderBookPage);
        continue;
      }
      const mine = own.get(n);
      const box = mine ? unionBox(globalBox, pad(mine)) : globalBox;
      try {
        const { dataUrl, ratio } = await renderCropped(pdf, n, box);
        const w = ratio >= SHEET_ASPECT ? PAGE_FRAME.canvasWidth : PAGE_FRAME.canvasHeight * ratio;
        const h = ratio >= SHEET_ASPECT ? PAGE_FRAME.canvasWidth / ratio : PAGE_FRAME.canvasHeight;
        pages.push({
          items: [{ type: 'image', dataUrl, w: Math.round(w), h: Math.round(h), isFullPage: true, fullBleed: true }],
          v: LAYOUT_VERSION,
        } as RenderBookPage);
      } catch (e) {
        console.warn(`Не вдалося намалювати сторінку PDF ${n}:`, e);
        pages.push({ items: [], v: LAYOUT_VERSION } as RenderBookPage);
      }
      done++;
      onProgress?.(20 + Math.round((done / count) * 80));
    }
    // Порожні сторінки в `seq` (на місці обкладинки й непарного змісту) тримають розвороти як у PDF:
    // його верстають розворотами (1+2, 3+4…), і без них карта на два аркуші тощо «розламалась» би.
    if (pages.length % 2 !== 0) pages.push({ items: [], v: LAYOUT_VERSION } as RenderBookPage);
    const toc = await readPdfToc(pdf, pdfToBookIndex(total, seq), contents);
    return { pages, toc, pageCount: pages.length };
  } finally {
    pdf.destroy();
  }
}
