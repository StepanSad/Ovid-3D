/**
 * Примітки в EPUB: де вони лежать, до чого прив'язані й що з них показувати внизу сторінки.
 *
 * Форми, які трапляються в книжках (усі зводимо до однієї — «посилання в тексті → примітка»):
 *  1. Calibre з FB2: кожна примітка в окремому файлі, який починається заголовком-міткою (`<h1 id="note_3"> 3 </h1>`),
 *     а далі йде текст; у тексті — `<a href="файл#note_3">[3]</a>`;
 *  2. примітки в тому ж файлі: `<a id="f3" href="#b3">3</a> Текст примітки` у кінці розділу, у тексті — `<a href="#f3">3</a>`;
 *  3. EPUB3: `<a epub:type="noteref" href="#fn1">1</a>` + `<aside epub:type="footnote" id="fn1">…</aside>`.
 *
 * Звичайні перехресні посилання й посилання власного змісту сюди не потрапляють: підпис мусить бути коротким номером
 * чи знаком, а блок, на який веде посилання, — починатися з того самого підпису (або посилання має тип noteref).
 *
 * Файл працює з DOM, але не залежить від epub.js і canvas — щоб його можна було тестувати.
 */
import { isInternalHref } from './epubContents';

/** Короткий номер чи знак примітки: «1», «[23]», «*», «†» */
export const NOTE_LABEL_RE = /^[[(]?(\d{1,4}|[*†‡§‖¶#])[\])]?\.?$/;

/** Скільки блоків тексту максимум належить одній примітці, коли вона йде за заголовком-міткою */
const MAX_NOTE_BLOCKS = 6;
/** Блок довший за це — не примітка, а звичайний текст (чи цілий розділ приміток) */
const MAX_NOTE_TEXT = 2500;

export interface NoteSource {
  /** Ключ файлу: ім'я без шляху, нижній регістр (як `sHref` у розборі) */
  key: string;
  body: Element;
  /** Піддерева, посилання в яких не є примітками (власний зміст книги) */
  ignore?: Element[];
}

export interface NoteEntry {
  /** Підпис без дужок: «3», «*» */
  label: string;
  /** Текстові блоки примітки, у порядку документа */
  blocks: Element[];
  /** Перший блок починається з підпису («3 Текст»), який треба зрізати */
  stripLabel: boolean;
}

export interface NoteDetection {
  /** Посилання в тексті → примітка (одна примітка може мати кілька посилань) */
  refs: Map<Element, NoteEntry>;
  /** Елементи (з усіма нащадками), які не мають потрапити в основний текст: підписи й тексти приміток */
  skip: Set<Element>;
}

const BLOCK_SELECTOR =
  'p, h1, h2, h3, h4, h5, h6, div, section, article, blockquote, li, dt, dd, aside, td, th, figcaption, caption, address, center, pre';
const BLOCK_TAGS = new Set(BLOCK_SELECTOR.split(',').map((s) => s.trim().toUpperCase()));

const squash = (s: string | null | undefined) => (s || '').replace(/[\s ​]+/g, ' ').trim();
const textOf = (el: Element) => squash(el.textContent);
const isBlock = (el: Element) => BLOCK_TAGS.has(el.tagName.toUpperCase());
const isLeafBlock = (el: Element) => isBlock(el) && !el.querySelector(BLOCK_SELECTOR);
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function closestBlock(el: Element): Element | null {
  let e: Element | null = el;
  while (e) {
    if (isBlock(e)) return e;
    e = e.parentElement;
  }
  return null;
}

/** Текстові листки (блоки без вкладених блоків) всередині елемента; для самого листка — він сам */
function leavesWithin(el: Element): Element[] {
  if (isLeafBlock(el)) return textOf(el) ? [el] : [];
  return Array.from(el.querySelectorAll(BLOCK_SELECTOR)).filter((e) => isLeafBlock(e) && textOf(e));
}

/** Ключ файлу з шляху чи href: ім'я без каталогів і параметрів, розкодоване, нижній регістр (так само, як `NoteSource.key`) */
export function fileKeyOf(path: string): string {
  let p = path;
  try {
    p = decodeURIComponent(path);
  } catch {
    /* лишаємо як є */
  }
  return (p.split('/').pop() || '').toLowerCase();
}

function decodeFragment(frag: string): string {
  try {
    return decodeURIComponent(frag);
  } catch {
    return frag;
  }
}

/** Підпис без дужок і крапки: «[12]» → «12» */
export function noteCore(label: string): string {
  return squash(label).replace(/[[\]().]/g, '');
}

/** «Текст починається з підпису»: «12 …», «[12] …», «12. …», «12) …». Текст перевіряють із пробілом у кінці. */
function labelEchoRe(core: string): RegExp {
  return new RegExp(`^[[(]?${escapeRe(core)}[\\])]?[.):\\s]`);
}

/** Чи починається текст із підпису */
function echoes(text: string, core: string): boolean {
  return !!core && labelEchoRe(core).test(text + ' ');
}

/** Текст без підпису на початку (якщо він там є) */
function withoutLabel(text: string, core: string): string {
  const full = text + ' ';
  const m = core ? labelEchoRe(core).exec(full) : null;
  return (m ? full.slice(m[0].length) : text).trim();
}

/**
 * Скільки символів на початку тексту займає підпис примітки («3 », «[3] », «3. »); 0, якщо текст не починається з підпису.
 * Використовується, щоб зрізати підпис із тексту примітки, яка стоїть в одному блоці з ним.
 */
export function labelPrefixLength(text: string, label: string): number {
  const core = noteCore(label);
  if (!core) return 0;
  // після підпису мусить іти розділювач чи кінець: «30 Текст» не починається з підпису «3»
  const m = new RegExp(`^\\s*[[(]?${escapeRe(core)}[\\])]?(?:[.):]\\s*|\\s+|$)`).exec(text);
  return m ? m[0].length : 0;
}

interface Candidate {
  a: Element;
  file: NoteSource;
  label: string;
  core: string;
  typed: boolean;
  target: Element;
  targetFile: string;
}

export function detectNotes(files: NoteSource[]): NoteDetection {
  const refs = new Map<Element, NoteEntry>();
  const skip = new Set<Element>();

  // id → елемент і текстові листки для кожного файлу
  const ids = new Map<string, Map<string, Element>>();
  const leavesByFile = new Map<string, Element[]>();
  for (const f of files) {
    const map = new Map<string, Element>();
    for (const el of Array.from(f.body.querySelectorAll('[id], a[name]'))) {
      const id = el.getAttribute('id');
      const name = el.tagName.toUpperCase() === 'A' ? el.getAttribute('name') : null;
      if (id && !map.has(id)) map.set(id, el);
      if (name && !map.has(name)) map.set(name, el);
    }
    ids.set(f.key, map);
    leavesByFile.set(
      f.key,
      Array.from(f.body.querySelectorAll(BLOCK_SELECTOR)).filter((e) => isLeafBlock(e) && textOf(e))
    );
  }

  // 1) кандидати: посилання з коротким підписом (чи типом noteref), що ведуть на якір
  const candidates: Candidate[] = [];
  for (const f of files) {
    const ignored = f.ignore || [];
    for (const a of Array.from(f.body.querySelectorAll('a[href]'))) {
      if (ignored.some((root) => root === a || root.contains(a))) continue;
      const href = a.getAttribute('href') || '';
      if (!isInternalHref(href)) continue;
      const hashAt = href.indexOf('#');
      if (hashAt < 0 || hashAt === href.length - 1) continue; // примітка — це якір у файлі
      const rawPath = href.slice(0, hashAt);
      const frag = decodeFragment(href.slice(hashAt + 1));

      const label = textOf(a);
      const typed = /noteref/i.test(a.getAttribute('epub:type') || '') || /doc-noteref/i.test(a.getAttribute('role') || '');
      if (!typed && !NOTE_LABEL_RE.test(label)) continue;
      if (typed && (!label || label.length > 8)) continue;

      // посилання мусить стояти у звичайному абзаці: у заголовку чи в контейнері з вкладеними блоками маркеру нема де
      // з'явитися, а примітку вже прибрали б з тексту
      const refBlock = closestBlock(a);
      if (!refBlock || !isLeafBlock(refBlock) || /^H[1-6]$/i.test(refBlock.tagName)) continue;

      const targetFile = rawPath ? fileKeyOf(rawPath) : f.key;
      const target = ids.get(targetFile)?.get(frag);
      if (!target || target === a || a.contains(target)) continue;
      candidates.push({ a, file: f, label, core: noteCore(label), typed, target, targetFile });
    }
  }

  // 2) блок, на який веде кожне посилання
  const blockOfTarget = (c: Candidate): Element | null => {
    if (isBlock(c.target)) return c.target;
    const cb = closestBlock(c.target);
    if (cb && isLeafBlock(cb)) return cb;
    // якір між абзацами (порожній <a id>): береться наступний листок за ним у порядку документа
    const leaves = leavesByFile.get(c.targetFile) || [];
    return leaves.find((l) => c.target.compareDocumentPosition(l) & 4 /* FOLLOWING */) || null;
  };
  const blockByCandidate = new Map<Candidate, Element>();
  const targetBlocks = new Set<Element>();
  for (const c of candidates) {
    const tb = blockOfTarget(c);
    if (tb) {
      blockByCandidate.set(c, tb);
      targetBlocks.add(tb);
    }
  }

  // 3) побудова примітки за блоком-ціллю
  const buildEntry = (tb: Element, c: Candidate): NoteEntry | null => {
    const text = textOf(tb);
    if (!text) return null;
    const inner = leavesWithin(tb);
    if (inner.length === 0) return null;
    const label = c.core || c.label;

    // контейнер, у якому перший листок — лише підпис («<div><h1>3</h1><p>текст</p></div>»)
    if (inner.length > 1 && echoes(textOf(inner[0]), c.core) && withoutLabel(textOf(inner[0]), c.core).length < 2) {
      const blocks = inner.slice(1);
      if (blocks.reduce((n, b) => n + textOf(b).length, 0) > MAX_NOTE_TEXT) return null;
      return { label, blocks, stripLabel: false };
    }

    // примітка всередині самого блоку (абзац із підписом, aside)
    if (c.typed || withoutLabel(text, c.core).length >= 2) {
      if (text.length > MAX_NOTE_TEXT) return null;
      return { label, blocks: inner, stripLabel: echoes(text, c.core) };
    }

    // блок — лише підпис (заголовок-мітка файлу приміток): текст примітки — наступні блоки до наступної мітки
    const leaves = leavesByFile.get(c.targetFile) || [];
    const idx = leaves.indexOf(inner[inner.length - 1]);
    if (idx < 0) return null;
    const blocks: Element[] = [];
    for (let k = idx + 1; k < leaves.length && blocks.length < MAX_NOTE_BLOCKS; k++) {
      const lf = leaves[k];
      if (targetBlocks.has(lf) || textOf(lf).length > MAX_NOTE_TEXT) break;
      blocks.push(lf);
    }
    return blocks.length > 0 ? { label, blocks, stripLabel: false } : null;
  };

  const addSkip = (root: Element) => {
    skip.add(root);
    root.querySelectorAll('*').forEach((e) => skip.add(e));
  };

  const entries = new Map<Element, NoteEntry>();
  for (const c of candidates) {
    const tb = blockByCandidate.get(c);
    // самопосилання: посилання лежить усередині блоку, на який веде
    if (!tb || tb === c.file.body || tb.contains(c.a)) continue;

    let entry = entries.get(tb);
    if (!entry) {
      // посилання без типу: блок мусить починатися з того самого підпису, а саме посилання — стояти всередині тексту
      // (а не бути цілим блоком, як рядок змісту)
      let ok = c.typed;
      if (!ok && echoes(textOf(tb), c.core)) {
        const refBlock = closestBlock(c.a);
        ok = !!refBlock && textOf(refBlock).length >= c.label.length + 8;
      }
      const built = ok ? buildEntry(tb, c) : null;
      if (!built) continue;
      entry = built;
      entries.set(tb, entry);
      addSkip(tb);
      entry.blocks.forEach(addSkip);
    }
    refs.set(c.a, entry);
  }

  return { refs, skip };
}
