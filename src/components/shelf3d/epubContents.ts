/**
 * Сторінки власного змісту EPUB. У застосунку є свій зміст, тож ці файли з книги прибираємо.
 * Файл без залежностей від epub.js/DOM — щоб його можна було тестувати.
 */
import { isContentsHeading } from './pdfContents';

export interface DocStats {
  /** Кілька перших коротких текстових блоків документа (заголовки) */
  headings: string[];
  /** Посилання на інші файли книги (не http/mailto тощо) */
  internalLinkCount: number;
  linkTextLength: number;
  totalTextLength: number;
  /** EPUB3 navigation document (`properties="nav"`) */
  isNavDocument: boolean;
}

/**
 * Файл — зміст, якщо це nav-документ EPUB3, або там заголовок «Зміст» і майже весь текст — посилання,
 * або це суцільний список із багатьох внутрішніх посилань. Звичайний розділ чи «Також від автора»
 * (кілька посилань) сюди не потрапляє.
 */
export function isContentsDocument(s: DocStats): boolean {
  if (s.isNavDocument) return true;
  const ratio = s.totalTextLength > 0 ? s.linkTextLength / s.totalTextLength : 0;
  const hasHeading = s.headings.some(isContentsHeading);
  if (hasHeading && s.internalLinkCount >= 3 && ratio >= 0.5) return true;
  return s.internalLinkCount >= 10 && ratio >= 0.8;
}

export interface CoverDocInput {
  /** У файлі майже немає тексту */
  textless: boolean;
  /** Кількість картинок (img / svg image) у файлі */
  imageCount: number;
  /** Єдина картинка файлу — це обкладинка з OPF */
  matchesOpfCover: boolean;
  /** OPF вказує файл обкладинки */
  hasOpfCover: boolean;
  /** Обкладинка вже знайдена раніше */
  coverAlreadyFound: boolean;
  /** Перший файл книги або ім'я містить «cover» */
  isCoverSpine: boolean;
}

/**
 * Файл — обкладинка (у книгу не потрапляє): без тексту, рівно одна картинка, і це або картинка з OPF,
 * або — коли знайдену раніше обкладинку ще не пропущено — перший такий файл на початку (чи будь-який,
 * якщо OPF обкладинки не вказує).
 */
export function isCoverDocument(i: CoverDocInput): boolean {
  if (!i.textless || i.imageCount !== 1) return false;
  if (i.matchesOpfCover) return true;
  return !i.coverAlreadyFound && (i.isCoverSpine || !i.hasOpfCover);
}

/** Службові заголовки, які конвертери часто лишають англійською, → українською. Ключ: нижній регістр без розділових знаків. */
const UK_HEADINGS: Record<string, string> = {
  annotation: 'Анотація',
  preface: 'Передмова',
  foreword: 'Передмова',
  introduction: 'Вступ',
  prologue: 'Пролог',
  epilogue: 'Епілог',
  afterword: 'Післямова',
  dedication: 'Присвята',
  epigraph: 'Епіграф',
  acknowledgements: 'Подяки',
  acknowledgments: 'Подяки',
  'about the author': 'Про автора',
  notes: 'Примітки',
  footnotes: 'Примітки',
  endnotes: 'Примітки',
  glossary: 'Глосарій',
  appendix: 'Додаток',
  bibliography: 'Бібліографія',
  colophon: 'Вихідні дані',
  map: 'Мапа',
  maps: 'Мапи',
  'title page': 'Титульна сторінка',
  cover: 'Обкладинка',
  contents: 'Зміст',
  'table of contents': 'Зміст',
};

/**
 * Українською книжкою (мова в метаданих «uk») заголовок «Annotation» виглядає чужорідно. Підміняємо лише
 * точні службові заголовки зі списку (кожен рядок окремо), решту тексту не чіпаємо. Для книжок іншою мовою
 * текст лишається як є. Регістр зберігається: «ANNOTATION» → «АНОТАЦІЯ».
 */
export function localizeStandardHeading(text: string, language: string | undefined | null): string {
  if (!language || !/^uk(\b|-|_)/i.test(language.trim())) return text;
  return text
    .split('\n')
    .map((line) => {
      const key = line.trim().replace(/[.:!]+$/, '').replace(/\s+/g, ' ').toLowerCase();
      const uk = UK_HEADINGS[key];
      if (!uk) return line;
      const letters = line.replace(/[^A-Za-z]/g, '');
      if (letters.length > 1 && letters === letters.toUpperCase()) return uk.toUpperCase();
      return uk;
    })
    .join('\n');
}

export interface ImagePlanInput {
  natW: number;
  natH: number;
  /** Розмір одного аркуша (полотна сторінки) */
  sheetW: number;
  sheetH: number;
  /** Ширина текстового блоку — до неї зменшуємо картинки, що йдуть у тексті */
  textW: number;
  /** Рамка для картинки на всю сторінку: поля як у тексту, щоб ілюстрація не здавалась завеликою */
  frameW: number;
  frameH: number;
  /** Відступ від країв розвороту для картинки на два аркуші, частка (0.03 = 3%) */
  inset?: number;
  /** Найбільше збільшення для однієї сторінки, при якому картинка ще пристойна (×1.5) */
  maxUpscale?: number;
  /** Найбільше збільшення для розвороту (×2.2): широка мапа на двох аркушах і так мало збільшується */
  spreadMaxUpscale?: number;
  /** Найменше відношення ширини до висоти для розвороту (1.25) */
  spreadMinAspect?: number;
  /**
   * Найбільше збільшення для «сторінкових» портретних картинок (титульні сторінки, форзаци, ілюстрації на всю сторінку):
   * у друкованій книзі вони займають сторінку цілком, тож тут допускаємо більше (×2).
   */
  pageLikeMaxUpscale?: number;
}

/** Картинка схожа на сторінку: портретна (≈ 2:3) і не мініатюра. */
export function isPageLike(natW: number, natH: number): boolean {
  const aspect = natW / Math.max(1, natH);
  return aspect >= 0.5 && aspect <= 0.85 && natH >= 500;
}

export interface ImagePlan {
  /**
   * full — окрема сторінка в рамці тексту; inline — іде в тексті після попереднього абзацу;
   * spread — на два аркуші (розворот): ліва половина на лівій сторінці, права — на правій.
   */
  mode: 'full' | 'inline' | 'spread';
  w: number;
  h: number;
}

/**
 * Як показати ілюстрацію:
 *  - дрібна (щит 134×154) або така, що потребує збільшення більш ніж ×1.5, лишається в природному розмірі
 *    й іде в тексті — розтягнута вона лише розмита;
 *  - тонка смужка (банер) іде в тексті по ширині тексту, а не сама на сторінці;
 *  - широка мапа з достатньою роздільністю — на розворот (на два аркуші), її пропорції майже збігаються з розворотом;
 *  - решта — на всю сторінку, але в рамці тексту (з тими ж полями), а не впритул до країв.
 */
export function planEpubImage(i: ImagePlanInput): ImagePlan {
  const inset = i.inset ?? 0.03;
  const maxUp = i.maxUpscale ?? 1.5;
  const spreadMaxUp = i.spreadMaxUpscale ?? 2.2;
  const minAspect = i.spreadMinAspect ?? 1.25;
  const natW = Math.max(1, i.natW);
  const natH = Math.max(1, i.natH);
  const round = (s: number) => ({ w: Math.round(natW * s), h: Math.round(natH * s) });

  const fitPage = Math.min(i.frameW / natW, i.frameH / natH);

  // тонка смужка — у тексті
  if (natH * fitPage < i.sheetH * 0.3) return { mode: 'inline', ...round(Math.min(i.textW / natW, maxUp)) };

  // широка картинка на розворот
  if (natW / natH >= minAspect) {
    const fitSpread = Math.min((2 * i.sheetW * (1 - 2 * inset)) / natW, (i.sheetH * (1 - 2 * inset)) / natH);
    if (fitSpread <= spreadMaxUp) return { mode: 'spread', ...round(fitSpread) };
  }

  // низька роздільність — природний розмір, не ширше за текст (сторінкові картинки терплять більше збільшення)
  const limit = isPageLike(natW, natH) ? i.pageLikeMaxUpscale ?? 2 : maxUp;
  if (fitPage > limit) return { mode: 'inline', ...round(Math.min(1, i.textW / natW)) };

  return { mode: 'full', ...round(fitPage) };
}

/** Скільки тексту (знаків) може бути на окремій сторінці вступу: титул, присвята, епіграф. Далі це вже суцільний текст. */
export const STANDALONE_FRONT_TEXT_MAX = 450;
/** Вступ закінчується з першим розділом (заголовком) або першим довгим файлом */
export const FRONT_MATTER_TEXT_END = 3000;

export interface FrontPageInput {
  /** Основний текст книги ще не починався (не було ні розділів, ні довгих файлів) */
  frontMatter: boolean;
  /** Довжина тексту файлу */
  textLength: number;
  imageCount: number;
  /** У файлі є заголовок розділу (тег h1–h6 чи назва зі змісту) */
  hasHeading: boolean;
  isContents: boolean;
  isCover: boolean;
}

/**
 * Файл — окрема сторінка вступу (титул, піваркуш, присвята, епіграф): без тексту (лише картинка) чи майже без нього,
 * до першого розділу. У друкованій книзі така сторінка лежить на окремому аркуші — справа, зі чистим зворотом, — а не
 * на звороті іншої сторінки. Імпринт зі штрихкодами й анотацією (кілька сотень знаків) сюди не належить: він іде далі.
 */
export function isStandaloneFrontPage(i: FrontPageInput): boolean {
  if (!i.frontMatter || i.isContents || i.isCover || i.hasHeading) return false;
  if (i.textLength <= 0 && i.imageCount <= 0) return false;
  return i.textLength <= STANDALONE_FRONT_TEXT_MAX;
}

/** Після цього файлу вступ закінчився: далі окремі сторінки вже не вирівнюються вправо */
export function endsFrontMatter(textLength: number, hasHeading: boolean): boolean {
  return hasHeading || textLength >= FRONT_MATTER_TEXT_END;
}

/** Посилання внутрішнє (на інший файл чи якір книги), а не зовнішнє. */
export function isInternalHref(href: string | null | undefined): boolean {
  if (!href) return false;
  return !/^[a-z][a-z0-9+.-]*:/i.test(href.trim());
}

/**
 * Блок — навігація, а не текст книги: щонайменше три внутрішні посилання, і вони складають майже весь текст блоку.
 * Так виглядає власний зміст, який Calibre дописує в кінець першого файлу («Анотація» + список «Розділ 1…Епілог»).
 * Список приміток чи звичайні переліки сюди не потрапляють: там посилання — лише маленька частина тексту.
 */
export function isNavigationBlock(el: Element): boolean {
  const squash = (s: string | null) => (s || '').replace(/\s+/g, '').length;
  const links = Array.from(el.querySelectorAll('a[href]')).filter((a) => isInternalHref(a.getAttribute('href')));
  if (links.length < 3) return false;
  const total = squash(el.textContent);
  if (!total) return false;
  let linked = 0;
  for (const a of links) linked += squash(a.textContent);
  return linked / total >= 0.85;
}

/**
 * Зовнішні блоки-навігація документа (вкладені всередину знайдених не повертаються): будь-який `<nav>`, а також
 * списки, таблиці й контейнери, що є суцільним переліком внутрішніх посилань.
 */
export function findNavigationBlocks(root: Element): Element[] {
  const found: Element[] = [];
  // p — стислий зміст в одному абзаці («I., II., III., …» посиланнями, як у Gutenberg)
  for (const el of Array.from(root.querySelectorAll('nav, ul, ol, dl, table, div, section, p'))) {
    if (found.some((f) => f.contains(el))) continue;
    if (el.tagName.toUpperCase() === 'NAV' || isNavigationBlock(el)) found.push(el);
  }
  return found;
}

/* ───────────────────────── власний зміст будь-якого видавництва ───────────────────────── */

/** Довший за це рядок — уже абзац тексту, а не запис змісту. */
const TOC_ENTRY_MAX_TEXT = 160;
/** Рядком змісту може бути лише блок: абзац, пункт списку, рядок таблиці… Слово-посилання всередині абзацу — ні. */
const TOC_ENTRY_TAGS = /^(P|DIV|LI|TR|DT|DD|H[1-6]|BLOCKQUOTE|SECTION|ARTICLE|ASIDE|NAV)$/;
/** Коротший за це рядок без збігу (розділювач «Частина перша», «* * *») може стояти всередині переліку. */
const TOC_GAP_MAX_TEXT = 40;

/** Куди веде запис навігації книги (NCX / nav): файл (ім'я в нижньому регістрі) і, може, якір. */
export interface TocNavTarget {
  file: string;
  anchor?: string;
}

/** Записи навігації книги для `findTocLikeBlocks`: ключі назв (`headingKey`) і куди кожна веде. */
export interface TocNavIndex {
  keys: string[];
  targets: Map<string, TocNavTarget[]>;
}

export function buildTocNavIndex(entries: { label: string; href: string }[]): TocNavIndex {
  const targets = new Map<string, TocNavTarget[]>();
  for (const e of entries) {
    const key = headingKey(e.label || '');
    if (!key) continue;
    const [path, anchor] = (e.href || '').split('#');
    const file = (path.split('/').pop() || '').split('?')[0].toLowerCase();
    const list = targets.get(key) || [];
    list.push(anchor ? { file, anchor } : { file });
    targets.set(key, list);
  }
  return { keys: Array.from(targets.keys()), targets };
}

/**
 * «Розділ 3 ........ 45», «Prologue … 9» → без номера сторінки й крапок-лідерів у кінці. Число, що є частиною назви
 * («Розділ 3»), теж зріжеться, тож рядок порівнюємо і цілим, і без хвоста.
 */
export function stripTocPageNumber(text: string): string {
  const t = text.trim();
  const m = /^(.*\p{L}.*?)[\s.·…_—–-]*\d{1,4}$/u.exec(t);
  return m ? m[1].trim() : t;
}

/** Ключі записів навігації, з якими збігається рядок: повністю, частиною (лише номер чи лише назва) чи з уточненням. */
function matchingTocKeys(text: string, nav: TocNavIndex): string[] {
  const out = new Set<string>();
  const tryKey = (key: string) => {
    if (key.length < 2) return;
    if (nav.targets.has(key)) out.add(key);
    if (key.length < 5) return;
    for (const navKey of nav.keys) {
      if (navKey.length < 5) continue;
      // запис = номер + назва, а рядок — лише одне з них (зміст без таблиці: «CHAPTER I.» і окремо назва)
      if (navKey.startsWith(key + ' ') || navKey.endsWith(' ' + key)) out.add(navKey);
      // рядок довший за запис на коротке уточнення («Пролог. Назва» проти «Пролог»)
      else if (key.startsWith(navKey + ' ') && key.length - navKey.length <= TOC_GAP_MAX_TEXT) out.add(navKey);
    }
  };
  const whole = headingKey(text);
  tryKey(whole);
  const stripped = headingKey(stripTocPageNumber(text));
  if (stripped !== whole) tryKey(stripped);
  return Array.from(out);
}

const squashedLength = (s: string | null | undefined) => (s || '').replace(/\s+/g, '').length;
const oneLine = (s: string | null | undefined) => (s || '').replace(/\s+/g, ' ').trim();

/** Щонайменше 80 % елементів — одного виду (рядки таблиці, пункти списку, абзаци). */
function isHomogeneous(els: Element[]): boolean {
  const counts = new Map<string, number>();
  let top = 0;
  for (const el of els) {
    const tag = el.tagName.toUpperCase();
    const n = (counts.get(tag) || 0) + 1;
    counts.set(tag, n);
    if (n > top) top = n;
  }
  return els.length > 0 && top / els.length >= 0.8;
}

/**
 * Власний зміст книги, хоч би як його зверстало видавництво: таблиця «CHAPTER I. | Назва» (Gutenberg), список посилань,
 * абзаци з номерами сторінок «Розділ 3 ...... 45», зміст узагалі без посилань. Ознака одна: щонайменше три рядки поспіль
 * (сусідні елементи) збігаються з записами навігації книги, а запис веде кудись далі — в інший файл або нижче в цьому.
 * Тож самі заголовки, на які веде навігація (титул, «Розділ 1» на початку розділу), сюди не потрапляють: вони — мета
 * запису, а не посилання на нього. Повертає зовнішні елементи, які треба пропустити: перелік (або його контейнер, якщо
 * в ньому нічого, крім переліку) і заголовок «Зміст» / «Contents» перед ним.
 */
export function findTocLikeBlocks(root: Element, nav: TocNavIndex, currentFile: string): Element[] {
  if (nav.keys.length < 3) return [];
  const file = currentFile.toLowerCase();
  const found: Element[] = [];
  const covered = (el: Element) => found.some((f) => f === el || f.contains(el));
  const isBlank = (el: Element) => squashedLength(el.textContent) === 0 && !el.querySelector('img, image, svg');

  const byId = new Map<string, Element>();
  root.querySelectorAll('[id]').forEach((el) => byId.set(el.getAttribute('id') || '', el));
  /** Запис веде в інший файл або на місце нижче за цей рядок у тому самому файлі */
  const pointsAhead = (el: Element, t: TocNavTarget) => {
    if (t.file && t.file !== file) return true;
    if (!t.anchor) return false; // на початок цього самого файлу — це вже позаду
    const target = byId.get(t.anchor);
    if (!target || target === el || el.contains(target)) return false;
    return Boolean(el.compareDocumentPosition(target) & 4); // Node.DOCUMENT_POSITION_FOLLOWING
  };
  const isEntry = (el: Element) => {
    if (!TOC_ENTRY_TAGS.test(el.tagName.toUpperCase())) return false;
    const text = oneLine(el.textContent);
    if (!text || text.length > TOC_ENTRY_MAX_TEXT) return false;
    return matchingTocKeys(text, nav).some((key) => (nav.targets.get(key) || []).some((t) => pointsAhead(el, t)));
  };

  const markRun = (parent: Element, kids: Element[], run: Element[]) => {
    let targets = run;
    if (run.length === kids.length && parent !== root) {
      // увесь контейнер — це перелік: піднімаємось, поки предок не містить нічого, крім нього
      let top = parent;
      const len = squashedLength(top.textContent);
      while (top.parentElement && top.parentElement !== root && squashedLength(top.parentElement.textContent) === len) {
        top = top.parentElement;
      }
      targets = [top];
    }
    for (const t of targets) if (!covered(t)) found.push(t);
    let prev = targets[0].previousElementSibling;
    while (prev && isBlank(prev)) prev = prev.previousElementSibling;
    const heading = prev ? oneLine(prev.textContent) : '';
    if (prev && !covered(prev) && heading.length <= TOC_GAP_MAX_TEXT && isContentsHeading(heading)) found.push(prev);
  };

  for (const parent of [root, ...Array.from(root.querySelectorAll('*'))]) {
    if (covered(parent)) continue;
    const kids = Array.from(parent.children).filter((c) => !isBlank(c));
    if (kids.length < 3) continue;
    const entry = kids.map(isEntry);
    const entries = entry.filter(Boolean).length;
    if (entries < 3) continue;
    // Однорідний перелік (усі рядки таблиці, пункти списку, абзаци-рядки в контейнері) — цілком або ніяк: інакше,
    // коли навігація описує лише частину рядків (список ілюстрацій), посеред переліку лишилась би дірка.
    if (parent !== root && isHomogeneous(kids)) {
      if (entries / kids.length >= 0.6) markRun(parent, kids, kids);
      continue;
    }
    let i = 0;
    while (i < kids.length) {
      if (!entry[i]) {
        i++;
        continue;
      }
      const run = [kids[i]];
      let hits = 1;
      let j = i + 1;
      while (j < kids.length) {
        if (entry[j]) {
          run.push(kids[j]);
          hits++;
          j++;
        } else if (j + 1 < kids.length && entry[j + 1] && oneLine(kids[j].textContent).length <= TOC_GAP_MAX_TEXT) {
          run.push(kids[j]); // короткий розділювач посеред переліку
          j++;
        } else {
          break;
        }
      }
      if (hits >= 3 && hits / run.length >= 0.7) markRun(parent, kids, run);
      i = j;
    }
  }
  return found;
}

/** Мінімальний вигляд запису змісту EPUB для злиття дублів. */
export interface MergeableTocItem {
  label: string;
  isDivider?: boolean;
  pageNumber?: number;
}

/**
 * Два записи змісту підряд на одній сторінці («Розділ 1» + «Народження в могилі») — це один розділ.
 * Розділювачі (частини, пори року) не зливаємо ні з чим. Записи без номера сторінки лишаємо як є.
 */
export function mergeSamePageToc<T extends MergeableTocItem>(items: T[]): T[] {
  const mergeable = (x: T) => !x.isDivider && x.pageNumber !== undefined;
  const out: T[] = [];
  for (const item of items) {
    const prev = out[out.length - 1];
    if (prev && mergeable(prev) && mergeable(item) && prev.pageNumber === item.pageNumber && item.label.trim()) {
      const head = prev.label.trim().replace(/[.:—–-]\s*$/, '');
      out[out.length - 1] = { ...prev, label: `${head}. ${item.label.trim()}` };
    } else {
      out.push(item);
    }
  }
  return out;
}

/* ───────────────────────── заголовки за змістом (toc) ───────────────────────── */

/** Ключ для порівняння заголовків: без регістру, розділових знаків і зайвих пробілів. */
export function headingKey(text: string): string {
  return text
    .replace(/[­​]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

export interface TocLabelInfo {
  /** `headingKey` назви запису змісту */
  key: string;
  /** 1 — частина (запис із вкладеними розділами), 2 — розділ */
  level: 1 | 2;
  /** Якір (`#id`) запису змісту, якщо є */
  anchor?: string;
}

export interface TocHeadingMatch {
  level: 1 | 2;
  /** Скільки блоків поспіль утворюють заголовок (назва розбита на «Розділ 1» + «Назва» — це 2) */
  span: number;
}

export interface TextBlockInfo {
  text: string;
  /** `id`/`name` елемента (щоб знайти початок розділу за якорем змісту) */
  id?: string | null;
}

/**
 * Конвертери (Calibre з MOBI тощо) часто лишають заголовки розділів звичайними абзацами без тегів `<h1>`–`<h6>`,
 * а назви розділів лежать тільки в змісті. Тому заголовком вважаємо один із перших блоків файлу, чий текст збігається
 * з назвою запису змісту, що веде на цей файл (чи блок з якорем цього запису). Повертає: індекс блоку → рівень.
 */
export function findTocHeadings(blocks: TextBlockInfo[], labels: TocLabelInfo[], maxBlocks = 8): Map<number, TocHeadingMatch> {
  const result = new Map<number, TocHeadingMatch>();
  const keys = blocks.map((b) => headingKey(b.text));
  let cursor = 0;

  for (const label of labels) {
    // 1) за якорем: блок із таким id — початок розділу, якщо він схожий на заголовок
    if (label.anchor) {
      const from = cursor;
      const at = blocks.findIndex((b, i) => i >= from && !!b.id && b.id === label.anchor);
      if (at >= 0 && keys[at] && blocks[at].text.trim().length <= 120 && !result.has(at)) {
        result.set(at, { level: label.level, span: 1 });
        cursor = at + 1;
        continue;
      }
    }
    if (!label.key) continue;

    // 2) за текстом серед перших блоків файлу
    const limit = Math.min(blocks.length, cursor + maxBlocks);
    for (let i = cursor; i < limit; i++) {
      const k = keys[i];
      if (!k) continue;
      if (blocks[i].text.trim().length > 140) break; // далі суцільний текст
      let span = 0;
      if (k === label.key) span = 1;
      else if (k.length >= 3 && label.key.startsWith(k + ' ') && keys[i + 1] && `${k} ${keys[i + 1]}` === label.key) span = 2;
      else if (k.length > label.key.length && label.key.length >= 3 && k.startsWith(label.key + ' ')) span = 1; // «Пролог. Назва» проти «Пролог»
      if (span > 0) {
        if (!result.has(i)) {
          result.set(i, { level: label.level, span });
          cursor = i + span;
        }
        break;
      }
    }
  }
  return result;
}

/* ───────────────────────── орнамент на великому полотні ───────────────────────── */

export interface InkBounds {
  /** Межі «чорнила» як частки розмірів зображення (0…1) */
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** Межі непорожніх пікселів (темніших за `threshold` і не прозорих) в RGBA-даних; null, якщо картинка порожня. */
export function inkBounds(rgba: ArrayLike<number>, w: number, h: number, threshold = 235): InkBounds | null {
  let minX = w;
  let minY = h;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const k = (y * w + x) * 4;
      const a = rgba[k + 3];
      if (a < 40) continue;
      const lum = 0.299 * rgba[k] + 0.587 * rgba[k + 1] + 0.114 * rgba[k + 2];
      if (lum >= threshold) continue;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  if (maxX < 0) return null;
  return { x0: minX / w, y0: minY / h, x1: (maxX + 1) / w, y1: (maxY + 1) / h };
}

/**
 * Велике полотно (сторінка зі скану), на якому лише невеликий орнамент — меч, віньєтка, лого. Такі картинки не можна
 * розтягувати на сторінку чи розворот: їх треба обрізати по орнаменту й поставити невеликими.
 */
export function isOrnamentBounds(b: InkBounds, natW: number, natH: number): boolean {
  if (natW < 500 || natH < 300) return false;
  const w = b.x1 - b.x0;
  const h = b.y1 - b.y0;
  return w <= 0.4 && h <= 0.5 && w * h <= 0.12;
}

/* ───────────────────────── порожні поля навколо вмісту ───────────────────────── */

/** Прямокутник у пікселях картинки */
export interface PixelRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * Межі вмісту картинки: усього, що відрізняється від фону полотна. Фон — домінуючий колір рамки (білий, чорний чи
 * будь-який інший), напівпрозорі пікселі зводяться на білий (так їх і видно на папері). Якщо ж фону не видно —
 * рамка строката (скан із шумом, градієнт, фотографія до самих країв), — обрізати нічого: повертає null. Порожня
 * картинка теж дає null. Вміст, що впирається в край (мозаїка обкладинок на всю висоту), фон не ховає: головне, щоб
 * більшість рамки й усі чотири кути були фоном.
 */
export function contentBounds(rgba: ArrayLike<number>, w: number, h: number, tolerance = 16): InkBounds | null {
  if (w < 8 || h < 8) return null;
  const n = w * h;
  const rgb = new Uint8Array(n * 3);
  for (let i = 0; i < n; i++) {
    const k = i * 4;
    const a = rgba[k + 3] / 255;
    rgb[i * 3] = Math.round(rgba[k] * a + 255 * (1 - a));
    rgb[i * 3 + 1] = Math.round(rgba[k + 1] * a + 255 * (1 - a));
    rgb[i * 3 + 2] = Math.round(rgba[k + 2] * a + 255 * (1 - a));
  }

  // фон — найчастіший колір рамки (у «кошиках» по 16 рівнів на канал)
  const bins = new Map<number, { count: number; r: number; g: number; b: number }>();
  let borderCount = 0;
  const addBorder = (x: number, y: number) => {
    const i = (y * w + x) * 3;
    const key = ((rgb[i] >> 4) << 8) | ((rgb[i + 1] >> 4) << 4) | (rgb[i + 2] >> 4);
    const bin = bins.get(key) || { count: 0, r: 0, g: 0, b: 0 };
    bin.count++;
    bin.r += rgb[i];
    bin.g += rgb[i + 1];
    bin.b += rgb[i + 2];
    bins.set(key, bin);
    borderCount++;
  };
  for (let x = 0; x < w; x++) {
    addBorder(x, 0);
    addBorder(x, h - 1);
  }
  for (let y = 1; y < h - 1; y++) {
    addBorder(0, y);
    addBorder(w - 1, y);
  }
  let top = { count: 0, r: 0, g: 0, b: 0 };
  bins.forEach((bin) => {
    if (bin.count > top.count) top = bin;
  });
  if (top.count < borderCount * 0.55) return null;
  const bg = [top.r / top.count, top.g / top.count, top.b / top.count];
  const differs = (x: number, y: number, tol: number) => {
    const i = (y * w + x) * 3;
    return Math.max(Math.abs(rgb[i] - bg[0]), Math.abs(rgb[i + 1] - bg[1]), Math.abs(rgb[i + 2] - bg[2])) > tol;
  };
  for (const [cx, cy] of [
    [0, 0],
    [w - 1, 0],
    [0, h - 1],
    [w - 1, h - 1],
  ]) {
    if (differs(cx, cy, tolerance * 2)) return null;
  }

  let minX = w;
  let minY = h;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (!differs(x, y, tolerance)) continue;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  if (maxX < 0) return null;
  return { x0: minX / w, y0: minY / h, x1: (maxX + 1) / w, y1: (maxY + 1) / h };
}

export interface TrimmedImagePlan {
  /** Що лишити від картинки (у її пікселях) */
  crop: PixelRect;
  /** Як показати обрізане */
  plan: ImagePlan;
}

/** Найбільше збільшення вмісту після обрізання полів: титул на полотні зі скромною роздільністю теж має стати на всю сторінку */
export const TRIMMED_MAX_UPSCALE = 2.5;

/**
 * Картинка на всю сторінку (титул, форзац, ілюстрація, мапа), намальована на великому полотні з порожніми полями: після
 * вписування полотна в сторінку вміст виходить дрібним, а сторінка — порожньою (титул 1300×1130 з написом посередині).
 * Обрізаємо поля (з невеликим запасом) і вписуємо в сторінку саме вміст; як у друкованій книзі, він може бути трохи
 * збільшений понад звичайну межу (до ×2.5), а якщо й цього мало — стає на сторінку найбільшим, що дозволяє роздільність.
 * Береться, лише коли вміст лишається сторінковою картинкою (не смужкою й не дрібницею) і стає помітно більшим
 * (щонайменше в `minGain` разів, але не більше ніж у `maxGain`: задум автора щодо розміру вмісту на полотні зберігаємо);
 * інакше null — картинка лишається як є.
 */
export function planTrimmedImage(
  input: ImagePlanInput,
  bounds: InkBounds | null,
  minGain = 1.12,
  maxGain = 2.2
): TrimmedImagePlan | null {
  if (!bounds) return null;
  const natW = Math.max(1, input.natW);
  const natH = Math.max(1, input.natH);
  const before = planEpubImage(input);
  if (before.mode === 'inline') return null;
  // маленький орнамент на великому полотні (меч, віньєтка, лого) лишається маленьким: це задум автора, а не недогляд
  if (isOrnamentBounds(bounds, natW, natH)) return null;

  const bw = (bounds.x1 - bounds.x0) * natW;
  const bh = (bounds.y1 - bounds.y0) * natH;
  const pad = Math.max(6, Math.round(Math.max(bw, bh) * 0.015));
  const x = Math.max(0, Math.floor(bounds.x0 * natW - pad));
  const y = Math.max(0, Math.floor(bounds.y0 * natH - pad));
  const w = Math.min(natW - x, Math.ceil(bw + 2 * pad));
  const h = Math.min(natH - y, Math.ceil(bh + 2 * pad));
  if (w < 16 || h < 16) return null;

  const up = TRIMMED_MAX_UPSCALE;
  let plan = planEpubImage({
    ...input,
    natW: w,
    natH: h,
    maxUpscale: Math.max(input.maxUpscale ?? 1.5, up),
    pageLikeMaxUpscale: Math.max(input.pageLikeMaxUpscale ?? 2, up),
  });
  let clamped = false;
  if (plan.mode === 'inline') {
    // не низька роздільність, а смужка (банер) — лишається в тексті; а от сторінковий вміст, якому не вистачає
    // пікселів, стає на сторінку найбільшим, що дозволено
    const fit = Math.min(input.frameW / w, input.frameH / h);
    if (fit <= up) return null;
    plan = { mode: 'full', w: Math.round(w * up), h: Math.round(h * up) };
    clamped = true;
  }

  // у скільки разів вміст став більшим, ніж коли вписували все полотно
  const scaleBefore = before.w / natW;
  let scale = plan.w / w;
  if (scale / scaleBefore > maxGain) {
    scale = scaleBefore * maxGain;
    plan = { mode: plan.mode, w: Math.round(w * scale), h: Math.round(h * scale) };
  }
  // дрібниця, якій не вистачає пікселів, не розтягується на сторінку: вона лишається такою, як її намалював автор
  if (clamped && plan.w * plan.h < 0.3 * input.frameW * input.frameH) return null;
  if (scale / scaleBefore < minGain) return null;
  return { crop: { x, y, w, h }, plan };
}

/** Відбиток вмісту файлу (довжина + вибірка байтів): щоб відрізнити ту саму картинку під іншою назвою. */
export function bytesFingerprint(bytes: ArrayLike<number>): string {
  const n = bytes.length;
  const step = Math.max(1, Math.floor(n / 4096));
  let h = 2166136261;
  for (let i = 0; i < n; i += step) {
    h ^= bytes[i];
    h = Math.imul(h, 16777619);
  }
  return `${n}:${(h >>> 0).toString(16)}`;
}
