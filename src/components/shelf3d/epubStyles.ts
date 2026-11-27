/**
 * Мінімальний розбирач CSS для EPUB. Рушій верстки малює текст сам і не має браузерного шару стилів, тож
 * вирівнювання (центр/право), жирний, курсив і розмір шрифту з таблиць стилів книги треба дістати вручну.
 * Підтримані селектори — прості: `tag`, `.class`, `tag.class` (їх, зокрема, видає Calibre: `.calibre_17 { text-align: center }`).
 * Складні (нащадки, псевдокласи, атрибути) пропускаємо: краще не застосувати правило, ніж застосувати хибно.
 *
 * Файл без залежностей від epub.js: приймає звичайні DOM-елементи, тож його можна тестувати.
 */

export interface StyleDecl {
  align?: 'left' | 'center' | 'right' | 'justify';
  italic?: boolean;
  bold?: boolean;
  /** Розмір шрифту відносно батьківського (1 = без змін) */
  size?: number;
  /** Лівий відступ блоку, em */
  marginLeft?: number;
}

export interface StyleSheetIndex {
  byTag: Map<string, StyleDecl>;
  byClass: Map<string, StyleDecl>;
  byTagClass: Map<string, StyleDecl>;
}

export function emptyStyleSheet(): StyleSheetIndex {
  return { byTag: new Map(), byClass: new Map(), byTagClass: new Map() };
}

const SIZE_KEYWORDS: Record<string, number> = {
  'xx-small': 0.6,
  'x-small': 0.7,
  small: 0.83,
  smaller: 0.83,
  medium: 1,
  large: 1.2,
  larger: 1.2,
  'x-large': 1.5,
  'xx-large': 2,
};

/** «1.4em», «120%», «12pt», «16px», «larger» → множник відносно батьківського (px/pt рахуємо від 16px = 12pt = 1). */
export function parseFontSize(value: string): number | undefined {
  const v = value.trim().toLowerCase();
  if (SIZE_KEYWORDS[v] !== undefined) return SIZE_KEYWORDS[v];
  const m = v.match(/^(-?\d*\.?\d+)\s*(em|rem|%|pt|px)?$/);
  if (!m) return undefined;
  const n = parseFloat(m[1]);
  if (!isFinite(n) || n <= 0) return undefined;
  switch (m[2]) {
    case '%':
      return n / 100;
    case 'pt':
      return n / 12;
    case 'px':
      return n / 16;
    default:
      return n; // em / rem / без одиниці
  }
}

function parseEm(value: string): number | undefined {
  const v = value.trim().toLowerCase();
  if (v === '0' || v === 'auto' || v === '') return v === 'auto' ? undefined : 0;
  const m = v.match(/^(-?\d*\.?\d+)\s*(em|rem|pt|px|%)?$/);
  if (!m) return undefined;
  const n = parseFloat(m[1]);
  if (!isFinite(n)) return undefined;
  switch (m[2]) {
    case 'pt':
      return n / 12;
    case 'px':
      return n / 16;
    case '%':
      return n / 100;
    default:
      return n;
  }
}

/** Розбирає список оголошень (`a: b; c: d`) у потрібні нам властивості. */
export function parseDeclarations(text: string): StyleDecl {
  const out: StyleDecl = {};
  for (const part of text.split(';')) {
    const i = part.indexOf(':');
    if (i < 0) continue;
    const prop = part.slice(0, i).trim().toLowerCase();
    const value = part.slice(i + 1).replace(/!important/i, '').trim();
    const lower = value.toLowerCase();
    switch (prop) {
      case 'text-align':
        if (lower === 'center' || lower === 'right' || lower === 'left' || lower === 'justify') out.align = lower;
        else if (lower === 'start') out.align = 'left';
        else if (lower === 'end') out.align = 'right';
        break;
      case 'font-style':
        if (lower === 'italic' || lower === 'oblique') out.italic = true;
        else if (lower === 'normal') out.italic = false;
        break;
      case 'font-weight': {
        if (lower === 'bold' || lower === 'bolder') out.bold = true;
        else if (lower === 'normal' || lower === 'lighter') out.bold = false;
        else {
          const n = parseInt(lower, 10);
          if (isFinite(n)) out.bold = n >= 600;
        }
        break;
      }
      case 'font-size': {
        const s = parseFontSize(value);
        if (s !== undefined) out.size = s;
        break;
      }
      case 'font': {
        // скорочений запис: беремо стиль/вагу/розмір, якщо вони там є
        if (/\bitalic\b|\boblique\b/i.test(value)) out.italic = true;
        if (/\bbold\b|\b[6-9]00\b/i.test(value)) out.bold = true;
        const sz = value.match(/(-?\d*\.?\d+(?:em|rem|%|pt|px))/i);
        if (sz) {
          const s = parseFontSize(sz[1]);
          if (s !== undefined) out.size = s;
        }
        break;
      }
      case 'margin-left': {
        const e = parseEm(value);
        if (e !== undefined) out.marginLeft = e;
        break;
      }
      case 'margin': {
        // 1 значення — усі боки; 2 — верх/низ, ліво/право; 3 — верх, ліво/право, низ; 4 — верх, право, низ, ліво
        const parts = value.split(/\s+/).filter(Boolean);
        const pick = parts.length === 1 ? parts[0] : parts.length === 2 || parts.length === 3 ? parts[1] : parts[3];
        const e = pick ? parseEm(pick) : undefined;
        if (e !== undefined) out.marginLeft = e;
        break;
      }
      default:
        break;
    }
  }
  return out;
}

function mergeDecl(into: StyleDecl, from: StyleDecl): StyleDecl {
  return { ...into, ...from };
}

/** Додає правила з тексту CSS до індексу (пізніші правила перекривають раніші). */
export function parseStyleSheet(css: string, into: StyleSheetIndex = emptyStyleSheet()): StyleSheetIndex {
  const clean = css.replace(/\/\*[\s\S]*?\*\//g, '').replace(/@[a-z-]+[^{;]*;/gi, '');
  // правила на кшталт @media/@page ігноруємо цілком: вони мають вкладені дужки
  const re = /([^{}]+)\{([^{}]*)\}/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(clean))) {
    const selectorText = m[1].trim();
    if (!selectorText || selectorText.startsWith('@')) continue;
    const decl = parseDeclarations(m[2]);
    if (Object.keys(decl).length === 0) continue;
    for (const sel of selectorText.split(',')) {
      const s = sel.trim();
      // лише прості селектори: tag, .class, tag.class
      const cls = s.match(/^([a-z][a-z0-9]*)?\.([A-Za-z_][\w-]*)$/i);
      if (cls) {
        const tag = (cls[1] || '').toLowerCase();
        const name = cls[2];
        const map = tag ? into.byTagClass : into.byClass;
        const key = tag ? `${tag}.${name}` : name;
        map.set(key, mergeDecl(map.get(key) || {}, decl));
        continue;
      }
      if (/^[a-z][a-z0-9]*$/i.test(s)) {
        const key = s.toLowerCase();
        into.byTag.set(key, mergeDecl(into.byTag.get(key) || {}, decl));
      }
    }
  }
  return into;
}

/** Стилі, які браузер дає тегам за замовчуванням. */
const TAG_DEFAULTS: Record<string, StyleDecl> = {
  b: { bold: true },
  strong: { bold: true },
  th: { bold: true, align: 'center' },
  i: { italic: true },
  em: { italic: true },
  cite: { italic: true },
  dfn: { italic: true },
  var: { italic: true },
  address: { italic: true },
  center: { align: 'center' },
  small: { size: 0.83 },
  big: { size: 1.2 },
  h1: { bold: true, size: 2 },
  h2: { bold: true, size: 1.5 },
  h3: { bold: true, size: 1.17 },
  h4: { bold: true },
  h5: { bold: true, size: 0.83 },
  h6: { bold: true, size: 0.67 },
};

export interface ResolvedStyle {
  align: 'left' | 'center' | 'right' | 'justify' | undefined;
  italic: boolean;
  bold: boolean;
  /** Розмір відносно основного тексту (добуток по ланцюжку предків) */
  size: number;
  /** Сукупний лівий відступ, em */
  marginLeft: number;
}

/** Оголошення, що стосуються самого елемента (теґ, класи, атрибут style). */
function declFor(el: Element, sheet: StyleSheetIndex): StyleDecl {
  const tag = el.tagName.toLowerCase();
  let d: StyleDecl = { ...(TAG_DEFAULTS[tag] || {}) };
  const authorTag = sheet.byTag.get(tag);
  if (authorTag) d = mergeDecl(d, authorTag);
  const classes = (el.getAttribute('class') || '').split(/\s+/).filter(Boolean);
  for (const c of classes) {
    const byClass = sheet.byClass.get(c);
    if (byClass) d = mergeDecl(d, byClass);
  }
  for (const c of classes) {
    const byTagClass = sheet.byTagClass.get(`${tag}.${c}`);
    if (byTagClass) d = mergeDecl(d, byTagClass);
  }
  const inline = el.getAttribute('style');
  if (inline) d = mergeDecl(d, parseDeclarations(inline));
  const alignAttr = (el.getAttribute('align') || '').toLowerCase();
  if (alignAttr === 'center' || alignAttr === 'right' || alignAttr === 'left' || alignAttr === 'justify') d.align = alignAttr;
  return d;
}

/**
 * Підсумковий стиль елемента з урахуванням успадкування: вирівнювання, курсив і жирний переходять від предків,
 * розмір множиться, відступ зліва накопичується (вкладені blockquote).
 */
export function resolveStyle(el: Element, sheet: StyleSheetIndex): ResolvedStyle {
  const chain: Element[] = [];
  for (let cur: Element | null = el; cur; cur = cur.parentElement) {
    chain.push(cur);
    if (chain.length > 24) break;
  }
  const out: ResolvedStyle = { align: undefined, italic: false, bold: false, size: 1, marginLeft: 0 };
  for (let i = chain.length - 1; i >= 0; i--) {
    const tag = chain[i].tagName.toLowerCase();
    if (tag === 'html') continue;
    const d = declFor(chain[i], sheet);
    if (d.align !== undefined) out.align = d.align;
    if (d.italic !== undefined) out.italic = d.italic;
    if (d.bold !== undefined) out.bold = d.bold;
    if (d.size !== undefined) out.size *= d.size;
    if (d.marginLeft !== undefined) out.marginLeft += d.marginLeft;
  }
  return out;
}
