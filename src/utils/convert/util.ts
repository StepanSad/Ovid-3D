/** Дрібні спільні функції конвертерів: екранування, кодування тексту, HTML → XHTML, імена файлів. */

export function escapeXml(s: string): string {
  // eslint-disable-next-line no-control-regex -- навмисно: вирізаємо символи, заборонені в XML 1.0
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g, ''); // заборонені в XML 1.0
}

/** Назва файлу без шляху й розширень («Книга.fb2.zip» → «Книга»). */
export function baseName(fileName: string): string {
  const name = fileName.split(/[\\/]/).pop() || fileName;
  return name.replace(/(\.fb2)?\.[^./]+$/i, '').trim() || name;
}

/** Розширення в нижньому регістрі без крапки; для «книга.fb2.zip» — «fb2.zip». */
export function extensionOf(fileName: string): string {
  const name = (fileName.split(/[\\/]/).pop() || '').toLowerCase();
  if (name.endsWith('.fb2.zip')) return 'fb2.zip';
  const i = name.lastIndexOf('.');
  return i >= 0 ? name.slice(i + 1) : '';
}

const MEDIA_BY_EXT: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
  webp: 'image/webp',
  svg: 'image/svg+xml',
  bmp: 'image/bmp',
};

export function mediaTypeFromName(name: string): string {
  return MEDIA_BY_EXT[extensionOf(name)] || 'application/octet-stream';
}

export function extFromMediaType(mediaType: string): string {
  const m = mediaType.toLowerCase();
  if (m.includes('jpeg') || m.includes('jpg')) return 'jpg';
  if (m.includes('png')) return 'png';
  if (m.includes('gif')) return 'gif';
  if (m.includes('webp')) return 'webp';
  if (m.includes('svg')) return 'svg';
  if (m.includes('bmp')) return 'bmp';
  return 'bin';
}

/** Тип зображення за першими байтами (довіряємо даним, а не підписам у файлі). */
export function sniffImageType(b: Uint8Array): string | null {
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8) return 'image/jpeg';
  if (b.length > 7 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png';
  if (b.length > 5 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return 'image/gif';
  if (b.length > 11 && b[0] === 0x52 && b[1] === 0x49 && b[8] === 0x57 && b[9] === 0x45) return 'image/webp';
  if (b.length > 1 && b[0] === 0x42 && b[1] === 0x4d) return 'image/bmp';
  return null;
}

/** Розміри зображення (PNG, JPEG, GIF) із заголовка файлу, без декодування. */
export function imageSize(b: Uint8Array): { w: number; h: number } | null {
  const u16 = (i: number) => (b[i] << 8) | b[i + 1];
  const u32 = (i: number) => ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0;
  if (b.length > 24 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return { w: u32(16), h: u32(20) };
  if (b.length > 10 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return { w: b[6] | (b[7] << 8), h: b[8] | (b[9] << 8) };
  if (b.length > 4 && b[0] === 0xff && b[1] === 0xd8) {
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) {
        i++;
        continue;
      }
      const marker = b[i + 1];
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        return { w: u16(i + 7), h: u16(i + 5) };
      }
      i += 2 + u16(i + 2);
    }
  }
  return null;
}

/** Безпечне ім'я ресурсу: латиниця, цифри, `.`, `_`, `-`. */
export function safeResourceName(raw: string, fallback: string, ext: string): string {
  const stem = raw
    .replace(/\.[^./]+$/, '')
    .replace(/[^A-Za-z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 60);
  return `${stem || fallback}.${ext}`;
}

/** Зробити імена унікальними: `a.jpg`, `a_2.jpg`, … */
export function uniqueName(name: string, used: Set<string>): string {
  if (!used.has(name)) {
    used.add(name);
    return name;
  }
  const dot = name.lastIndexOf('.');
  const stem = dot >= 0 ? name.slice(0, dot) : name;
  const ext = dot >= 0 ? name.slice(dot) : '';
  for (let n = 2; ; n++) {
    const candidate = `${stem}_${n}${ext}`;
    if (!used.has(candidate)) {
      used.add(candidate);
      return candidate;
    }
  }
}

export function base64ToBytes(b64: string): Uint8Array {
  const clean = b64.replace(/\s+/g, '');
  const bin = atob(clean);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Природне сортування імен файлів: page2 < page10. */
export function naturalCompare(a: string, b: string): number {
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
}

/**
 * Декодує текстові байти: BOM UTF-8/UTF-16, інакше UTF-8; якщо в UTF-8 є помилки — windows-1251
 * (старі українські/російські тексти). `declared` — кодування з XML/HTML-заголовка, якщо воно є.
 */
export function decodeText(bytes: Uint8Array, declared?: string): string {
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return new TextDecoder('utf-8').decode(bytes.subarray(3));
  }
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes.subarray(2));
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes.subarray(2));

  if (declared) {
    try {
      return new TextDecoder(declared.trim().toLowerCase()).decode(bytes);
    } catch {
      /* невідоме кодування — пробуємо далі */
    }
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1251').decode(bytes);
  }
}

/** Кодування з `<?xml ... encoding="..."?>` або `<meta charset>` на початку файлу. */
export function declaredEncoding(bytes: Uint8Array): string | undefined {
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, 400));
  const xml = head.match(/<\?xml[^>]*encoding\s*=\s*["']([^"']+)["']/i);
  if (xml) return xml[1];
  const meta = head.match(/<meta[^>]*charset\s*=\s*["']?([\w-]+)/i);
  return meta ? meta[1] : undefined;
}

const DROP_TAGS = new Set(['script', 'style', 'iframe', 'object', 'embed', 'link', 'meta', 'noscript', 'form', 'input', 'button', 'select', 'textarea', 'video', 'audio', 'canvas']);
const KEEP_ATTRS = new Set(['src', 'alt', 'href', 'id', 'colspan', 'rowspan']);

/**
 * HTML → well-formed XHTML для <body>: прибирає скрипти, стилі, обробники подій і класи,
 * лишає лише потрібні атрибути. `resolveSrc` може підмінити `src` картинок (або повернути null — прибрати).
 */
export function htmlToXhtmlBody(html: string, resolveSrc?: (src: string) => string | null): string {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const body = doc.body;
  if (!body) return '';

  const walk = (el: Element) => {
    Array.from(el.children).forEach((child) => {
      const tag = child.tagName.toLowerCase();
      if (DROP_TAGS.has(tag)) {
        child.remove();
        return;
      }
      Array.from(child.attributes).forEach((attr) => {
        if (!KEEP_ATTRS.has(attr.name.toLowerCase())) child.removeAttribute(attr.name);
      });
      const href = child.getAttribute('href');
      if (href && /^\s*javascript:/i.test(href)) child.removeAttribute('href');
      if (tag === 'img' || tag === 'image') {
        const src = child.getAttribute('src') || '';
        const resolved = resolveSrc ? resolveSrc(src) : src;
        if (!resolved) {
          child.remove();
          return;
        }
        child.setAttribute('src', resolved);
        if (!child.hasAttribute('alt')) child.setAttribute('alt', '');
      }
      walk(child);
    });
  };
  walk(body);

  const serialized = new XMLSerializer().serializeToString(body);
  // <body xmlns="…">…</body> → лише вміст; xmlns на корені лишаємо дочірнім елементам не потрібним
  return serialized
    .replace(/^<body[^>]*>/, '')
    .replace(/<\/body>$/, '')
    .replace(/\sxmlns="http:\/\/www\.w3\.org\/1999\/xhtml"/g, '');
}
