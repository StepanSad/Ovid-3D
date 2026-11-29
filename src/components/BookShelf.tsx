import React, {
  useState,
  useEffect,
  useCallback,
  useRef,
  Suspense,
  useMemo,
} from 'react';
import ePub from 'epubjs';
import { isPdfBuffer } from '../utils/fileFormat';
import { FORMAT_NAMES, SUPPORTED_ACCEPT, convertToEpub, detectFormat } from '../utils/convert/toEpub';
import { useI18n } from '../i18n';
import { AboutDialog } from './AboutDialog';
import { ShortcutsDialog } from './shortcuts/ShortcutsDialog';
import { WhatsNewDialog } from './whatsNew/WhatsNewDialog';
import { WHATS_NEW_SEEN_KEY, WHATS_NEW_VERSION, whatsNewOnStart } from './whatsNew/whatsNew';
import { useUpdateState } from '../updates/useUpdateState';
import { hasUpdateToInstall } from '../updates/updateState';
import { db, BookRecord } from '../db';
import { v4 as uuidv4 } from 'uuid';
import {
  Book,
  ShelfMoveTarget,
  ShelfUploadTarget,
  UserBookProgress,
} from './shelf3d/types';
import {
  SHELF_THEMES,
  getShelfTheme,
  loadShelfThemePref,
  saveShelfThemePref,
} from './shelf3d/shelfThemes';
import { DEFAULT_CLOSET, findSpotForNewBook, layoutCloset, type BookMove, type ClosetState } from './shelf3d/closet';
import { loadOrMigrateCloset, saveClosetChange } from './shelf3d/closetStore';
import { spineWidth } from './shelf3d/layout';
import {
  WALLPAPERS,
  getWallpaper,
  loadWallpaperPref,
  renderWallpaperTile,
  saveWallpaperPref,
} from './shelf3d/wallpapers';
import { useBackdropClose } from './useBackdropClose';
import './BookShelf.css';

const BookShelf3D = React.lazy(() => import('./shelf3d/BookShelf3D'));

interface BookShelfProps {
  onSelectBook?: (bookUuid: string) => void;
}

function calculateSpineRatio(pageCount: number): number {
  const minRatio = 0.09;
  const maxRatio = 0.32;
  const ratio = 0.08 + (pageCount / 1000) * 0.20;
  return Math.min(maxRatio, Math.max(minRatio, Math.round(ratio * 1000) / 1000));
}

function generateSpineTexture(title: string, author: string, baseHex: string, spineRatio: number = 0.18): string {
  const canvas = document.createElement('canvas');
  const h = 1200;
  const w = Math.max(120, Math.round(h * spineRatio));
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  let r = 40, g = 30, b = 25;
  if (baseHex.startsWith('#') && baseHex.length === 7) {
    r = parseInt(baseHex.slice(1, 3), 16);
    g = parseInt(baseHex.slice(3, 5), 16);
    b = parseInt(baseHex.slice(5, 7), 16);
  }
  const brightness = (r * 299 + g * 587 + b * 114) / 1000;
  const isLightSpine = brightness > 140;

  ctx.fillStyle = baseHex;
  ctx.fillRect(0, 0, w, h);

  const imgData = ctx.getImageData(0, 0, w, h);
  const data = imgData.data;
  for (let i = 0; i < data.length; i += 4) {
    const grain = (Math.random() - 0.5) * 8;
    data[i] = Math.min(255, Math.max(0, data[i] + grain));
    data[i + 1] = Math.min(255, Math.max(0, data[i + 1] + grain));
    data[i + 2] = Math.min(255, Math.max(0, data[i + 2] + grain));
  }
  ctx.putImageData(imgData, 0, 0);

  const textColor = isLightSpine ? 'rgba(20, 20, 22, 0.92)' : 'rgba(244, 240, 230, 0.95)';
  const authorColor = isLightSpine ? 'rgba(30, 30, 32, 0.72)' : 'rgba(220, 214, 200, 0.75)';

  ctx.save();
  ctx.translate(w / 2, h / 2 - 20);
  ctx.rotate(Math.PI / 2);

  const maxTitleLen = 650;
  let titleFontSize = Math.min(42, Math.max(22, Math.floor(w * 0.28)));
  ctx.font = `600 ${titleFontSize}px "Literata", "Georgia", "Times New Roman", serif`;
  let titleMeasured = ctx.measureText(title).width;
  if (titleMeasured > maxTitleLen) {
    titleFontSize = Math.max(18, Math.floor(titleFontSize * (maxTitleLen / titleMeasured)));
    ctx.font = `600 ${titleFontSize}px "Literata", "Georgia", "Times New Roman", serif`;
  }

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = textColor;
  ctx.fillText(title, 0, 0);
  ctx.restore();

  const isThickSpine = spineRatio >= 0.22;

  if (author && author !== 'Невідомий автор' && author !== 'Unknown Author' && author !== 'EPUB') {
    ctx.save();
    ctx.fillStyle = authorColor;

    if (isThickSpine) {
      ctx.translate(w / 2, h - 90);
      let authorFontSize = Math.min(24, Math.floor(w * 0.12));
      ctx.font = `500 ${authorFontSize}px "Literata", "Georgia", serif`;
      let authorMeasured = ctx.measureText(author).width;
      const maxW = w - 24;

      if (authorMeasured > maxW) {
        authorFontSize = Math.max(12, Math.floor(authorFontSize * (maxW / authorMeasured)));
        ctx.font = `500 ${authorFontSize}px "Literata", "Georgia", serif`;
      }

      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(author, 0, 0);
    } else {
      ctx.translate(w / 2, h - 120);
      ctx.rotate(Math.PI / 2);
      const maxAuthorLen = 160;
      let authorFontSize = Math.min(22, Math.max(14, Math.floor(w * 0.18)));
      ctx.font = `500 ${authorFontSize}px "Literata", "Georgia", serif`;
      let authorMeasured = ctx.measureText(author).width;

      if (authorMeasured > maxAuthorLen) {
        authorFontSize = Math.max(11, Math.floor(authorFontSize * (maxAuthorLen / authorMeasured)));
        ctx.font = `500 ${authorFontSize}px "Literata", "Georgia", serif`;
      }

      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(author, 0, 0);
    }
    ctx.restore();
  }

  return canvas.toDataURL('image/jpeg', 0.96);
}

const PRESET_SPINE_COLORS = [
  { name: 'Синій', hex: '#162238' },
  { name: 'Бордовий', hex: '#3d1c24' },
  { name: 'Смарагдовий', hex: '#183324' },
  { name: 'Шоколадний', hex: '#2e1f18' },
  { name: 'Бежевий', hex: '#c2b39b' },
  { name: 'Вугільний', hex: '#1f2022' },
  { name: 'Теракотовий', hex: '#442519' },
];

const PRESET_EDGE_COLORS = [
  { hex: '#7a1c1d' },
  { hex: '#18181a' },
  { hex: '#c5a059' },
  { hex: '#1c382b' },
  { hex: '#1b2a4a' },
  { hex: '#3b1c4a' },
];

async function extractDominantCoverColor(imgSrc: string): Promise<string> {
  return new Promise((resolve) => {
    const fallbackPalette = ['#162238', '#3d1c24', '#183324', '#2e1f18', '#261b2e', '#3a271d'];

    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d');
      const sampleW = 60;
      const sampleH = 80;
      canvas.width = sampleW;
      canvas.height = sampleH;
      if (!ctx) return resolve(fallbackPalette[0]);

      ctx.drawImage(img, 0, 0, sampleW, sampleH);
      const data = ctx.getImageData(0, 0, sampleW, sampleH).data;

      const buckets: Record<string, { r: number; g: number; b: number; count: number }> = {};

      for (let i = 0; i < data.length; i += 4) {
        const cr = data[i];
        const cg = data[i + 1];
        const cb = data[i + 2];

        const qr = Math.floor(cr / 32) * 32;
        const qg = Math.floor(cg / 32) * 32;
        const qb = Math.floor(cb / 32) * 32;
        const key = `${qr},${qg},${qb}`;

        if (!buckets[key]) {
          buckets[key] = { r: 0, g: 0, b: 0, count: 0 };
        }
        buckets[key].r += cr;
        buckets[key].g += cg;
        buckets[key].b += cb;
        buckets[key].count++;
      }

      const sortedBuckets = Object.values(buckets).sort((a, b) => b.count - a.count);

      let best = sortedBuckets[0];
      for (const b of sortedBuckets) {
        const avgR = b.r / b.count;
        const avgG = b.g / b.count;
        const avgB = b.b / b.count;
        const brightness = (avgR * 299 + avgG * 587 + avgB * 114) / 1000;

        if (brightness < 240) {
          best = b;
          break;
        }
      }

      if (!best || best.count === 0) {
        return resolve(fallbackPalette[0]);
      }

      let r = Math.round(best.r / best.count);
      let g = Math.round(best.g / best.count);
      let b = Math.round(best.b / best.count);

      const brightness = (r * 299 + g * 587 + b * 114) / 1000;
      if (brightness > 130) {
        r = Math.floor(r * 0.92);
        g = Math.floor(g * 0.92);
        b = Math.floor(b * 0.92);
      } else {
        r = Math.floor(r * 0.85);
        g = Math.floor(g * 0.85);
        b = Math.floor(b * 0.85);
      }

      const hex = '#' + [r, g, b].map((x) => x.toString(16).padStart(2, '0')).join('');
      resolve(hex);
    };
    img.onerror = () => resolve(fallbackPalette[0]);
    img.src = imgSrc;
  });
}

export const BookShelf: React.FC<BookShelfProps> = ({ onSelectBook }) => {
  const { t, locale, setLocale } = useI18n();
  const [books, setBooks] = useState<Book[]>([]);
  const [bookProgressMap, setBookProgressMap] = useState<Map<string, UserBookProgress>>(new Map());
  const [loading, setLoading] = useState(true);
  const [isReadingMode, setIsReadingMode] = useState(false);
  const [openDockMenu, setOpenDockMenu] = useState<'help' | 'theme' | 'wallpaper' | null>(null);
  // Шафа з широкими полицями; поки її не прочитано (і, за потреби, не перенесено зі старої сітки),
  // книжки не показуємо: їхні позиції ще в старому форматі
  const [closet, setCloset] = useState<ClosetState | null>(null);
  const [wallpaper, setWallpaper] = useState(loadWallpaperPref);
  const [aboutOpen, setAboutOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const closeShortcuts = useCallback(() => setShortcutsOpen(false), []);
  // «Що нового» — один раз після оновлення (див. whatsNewOnStart)
  const [whatsNewOpen, setWhatsNewOpen] = useState(false);
  const closeWhatsNew = useCallback(() => setWhatsNewOpen(false), []);
  const whatsNewChecked = useRef(false);
  // Автооновлення: позначка на кнопці «?», коли знайдено нову версію (деталі й кнопки в «Про програму»)
  const { state: updateState } = useUpdateState();
  const updateReady = hasUpdateToInstall(updateState);
  const [shelfTheme, setShelfTheme] = useState(loadShelfThemePref);
  const dockRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const pendingTargetSlot = useRef<{ row: number; col: number } | null>(null);

  const [editingBook, setEditingBook] = useState<BookRecord | null>(null);
  const editBackdrop = useBackdropClose(() => setEditingBook(null));
  const [editTitle, setEditTitle] = useState('');
  const [editAuthor, setEditAuthor] = useState('');
  const [editColor, setEditColor] = useState('#162238');
  const [editCover, setEditCover] = useState<string | undefined>(undefined);
  const [editRatio, setEditRatio] = useState<number>(0.18);
  const [editEdgeColor, setEditEdgeColor] = useState<string | undefined>(undefined);
  const coverInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (editingBook) setEditingBook(null);
        if (openDockMenu) setOpenDockMenu(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [editingBook, openDockMenu]);

  // F1 — довідка «Клавіші й жести» звідусіль (і з полиці, і під часу читання); ще раз F1 — закрити.
  // Поверх іншої картки (редагування, «Про програму», «Що нового») не відкриваємо.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'F1') return;
      e.preventDefault();
      if (editingBook || aboutOpen || whatsNewOpen) return;
      setOpenDockMenu(null);
      setShortcutsOpen((open) => !open);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [editingBook, aboutOpen, whatsNewOpen]);

  // Перший запуск оновленої програми: коли бібліотека завантажилась, один раз показуємо «Що нового»
  useEffect(() => {
    if (loading || whatsNewChecked.current) return;
    whatsNewChecked.current = true;
    let seen: string | null = null;
    try {
      seen = localStorage.getItem(WHATS_NEW_SEEN_KEY);
    } catch {
      /* сховище недоступне — просто не покажемо */
    }
    const { show, markSeen } = whatsNewOnStart(seen, books.length > 0);
    if (markSeen) {
      try {
        localStorage.setItem(WHATS_NEW_SEEN_KEY, WHATS_NEW_VERSION);
      } catch {
        /* без сховища аркуш з'явиться й наступного разу — не біда */
      }
    }
    if (show) setWhatsNewOpen(true);
  }, [loading, books.length]);

  // Мініатюри шпалер для меню (малюються один раз)
  const wallpaperThumbs = useMemo(() => {
    const map = new Map<string, string>();
    if (openDockMenu !== 'wallpaper') return map;
    for (const w of WALLPAPERS) map.set(w.id, renderWallpaperTile(w, 96).toDataURL());
    return map;
  }, [openDockMenu]);

  const fetchLocalBooks = useCallback(async () => {
    try {
      const localRecords = await db.books.toArray();

      localRecords.sort((a, b) => {
        if ((a.shelf_row ?? 0) !== (b.shelf_row ?? 0)) return (a.shelf_row ?? 0) - (b.shelf_row ?? 0);
        if ((a.shelf_col ?? 0) !== (b.shelf_col ?? 0)) return (a.shelf_col ?? 0) - (b.shelf_col ?? 0);
        return (a.shelf_position ?? 0) - (b.shelf_position ?? 0);
      });

      for (const rec of localRecords) {
        if (!rec.id) continue;
        const color = rec.spineColor || '#162238';
        const ratio = rec.spineRatio || (rec.pageCount ? calculateSpineRatio(rec.pageCount) : 0.18);
        const newSpine = generateSpineTexture(rec.title, rec.author, color, ratio);
        if (rec.spineUrl !== newSpine || !rec.spineRatio) {
          await db.books.update(rec.id, { spineUrl: newSpine, spineRatio: ratio });
          rec.spineUrl = newSpine;
          rec.spineRatio = ratio;
        }
      }
      
      const mappedBooks: Book[] = localRecords.map((rec, index) => ({
        id: rec.id || index + 1,
        uuid: rec.uuid,
        title: rec.title,
        original_title: rec.title,
        author: rec.author || (locale === 'uk' ? 'Невідомий автор' : 'Unknown Author'),
        book_cover_img_url: rec.coverUrl || null,
        book_spine_img_url: rec.spineUrl || null,
        status: 'ready' as const,
        user_id: 1,
        shelf_slot_id: 1,
        shelf_row: rec.shelf_row !== undefined ? rec.shelf_row : 0,
        shelf_col: rec.shelf_col !== undefined ? rec.shelf_col : 0,
        shelf_position: rec.shelf_position !== undefined ? rec.shelf_position : index,
        spineRatio: rec.spineRatio || (rec.pageCount ? calculateSpineRatio(rec.pageCount) : 0.18),
        edgeColor: rec.edgeColor || undefined,
        language_pair: 'en-none',
        created_at: rec.lastRead?.toISOString() || new Date().toISOString(),
        updated_at: rec.lastRead?.toISOString() || new Date().toISOString(),
      } as any));

      const progressMap = new Map<string, UserBookProgress>();
      localRecords.forEach((rec) => {
        progressMap.set(rec.uuid, {
          reading_progress: typeof rec.progress === 'number' ? rec.progress : 0,
          is_completed: typeof rec.progress === 'number' && rec.progress >= 100,
          last_read_at: rec.lastRead?.toISOString() || new Date().toISOString(),
        } as any);
      });

      setBooks(mappedBooks);
      setBookProgressMap(progressMap);
      setLoading(false);
    } catch (err) {
      console.error('Помилка завантаження книг:', err);
      setLoading(false);
    }
  }, [locale]);

  useEffect(() => {
    let cancelled = false;
    loadOrMigrateCloset()
      .then((c) => {
        if (!cancelled) setCloset(c);
      })
      .catch((err) => {
        console.error('Не вдалося прочитати шафу:', err);
        // Без запису шафи книжки однаково показуємо (позиції, яких шафа не знає, layoutCloset не губить)
        if (!cancelled) setCloset({ ...DEFAULT_CLOSET });
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const closetReady = closet !== null;
  useEffect(() => {
    if (closetReady) fetchLocalBooks();
  }, [fetchLocalBooks, closetReady]);

  const handleShelfTheme = useCallback((id: string) => {
    setShelfTheme(id);
    saveShelfThemePref(id);
    setOpenDockMenu(null);
  }, []);

  const handleWallpaper = useCallback((id: string) => {
    setWallpaper(id);
    saveWallpaperPref(id);
    setOpenDockMenu(null);
  }, []);

  // Зміна форми шафи: одразу на екрані, у базу — слідом (разом із переміщеннями книжок між секціями)
  const handleClosetChange = useCallback(
    (next: ClosetState, moves: BookMove[]) => {
      setCloset(next);
      if (moves.length > 0) {
        const byUuid = new Map(moves.map((m) => [m.uuid, m]));
        setBooks((prev) =>
          prev.map((b) => {
            const m = byUuid.get(b.uuid);
            return m ? ({ ...b, shelf_row: m.row, shelf_col: m.sectionId, shelf_position: m.position } as Book) : b;
          })
        );
      }
      saveClosetChange(next, moves).catch((err) => {
        console.error('Не вдалося зберегти шафу:', err);
        fetchLocalBooks();
      });
    },
    [fetchLocalBooks]
  );

  const handleMoveBook = async (
    bookUuid: string,
    target: ShelfMoveTarget,
    insertIndex: number
  ) => {
    const allRecords = await db.books.toArray();
    const movedBook = allRecords.find((b) => b.uuid === bookUuid);
    if (!movedBook || !movedBook.id) return;

    const targetBayBooks = allRecords
      .filter(
        (b) => b.uuid !== bookUuid && (b.shelf_row ?? 0) === target.row && (b.shelf_col ?? 0) === target.col
      )
      .sort((a, b) => (a.shelf_position ?? 0) - (b.shelf_position ?? 0));

    const otherBooks = allRecords.filter(
      (b) => b.uuid !== bookUuid && ((b.shelf_row ?? 0) !== target.row || (b.shelf_col ?? 0) !== target.col)
    );

    const clampedIndex = Math.max(0, Math.min(targetBayBooks.length, insertIndex));
    targetBayBooks.splice(clampedIndex, 0, {
      ...movedBook,
      shelf_row: target.row,
      shelf_col: target.col,
    });

    const updatedTargetList = targetBayBooks.map((b, i) => ({
      ...b,
      shelf_position: i,
    }));

    const newAllList = [...otherBooks, ...updatedTargetList];
    setBooks(newAllList.map((rec) => ({
      id: rec.id || 1,
      uuid: rec.uuid,
      title: rec.title,
      original_title: rec.title,
      author: rec.author || 'EPUB',
      book_cover_img_url: rec.coverUrl || null,
      book_spine_img_url: rec.spineUrl || null,
      status: 'ready' as const,
      user_id: 1,
      shelf_slot_id: 1,
      shelf_row: rec.shelf_row ?? 0,
      shelf_col: rec.shelf_col ?? 0,
      shelf_position: rec.shelf_position ?? 0,
      spineRatio: rec.spineRatio || 0.18,
      edgeColor: rec.edgeColor || undefined,
      language_pair: 'en-none',
      created_at: rec.lastRead?.toISOString() || new Date().toISOString(),
      updated_at: rec.lastRead?.toISOString() || new Date().toISOString(),
    } as any)));

    for (const b of updatedTargetList) {
      if (b.id) {
        await db.books.update(b.id, {
          shelf_row: target.row,
          shelf_col: target.col,
          shelf_position: b.shelf_position,
        });
      }
    }
  };

  const handleUploadToSlot = (target: ShelfUploadTarget) => {
    pendingTargetSlot.current = { row: target.row, col: target.col };
    fileInputRef.current?.click();
  };

  const handleFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    let buffer = await file.arrayBuffer();
    const fallbackTitle = file.name.replace(/(\.fb2)?\.[^/.]+$/i, '');

    // Формат за вмістом. EPUB і PDF читаємо як є, решту (FB2, MOBI, TXT, DOCX…) перетворюємо на EPUB:
    // далі працює вся звичайна логіка — обкладинка, зміст, сторінки, ілюстрації.
    const resetInput = () => {
      pendingTargetSlot.current = null;
      if (fileInputRef.current) fileInputRef.current.value = '';
    };
    const format = await detectFormat(file.name, new Uint8Array(buffer));
    if (!format) {
      window.alert(locale === 'uk' ? 'Цей формат не підтримується.' : 'This file format is not supported.');
      resetInput();
      return;
    }
    if (format !== 'epub' && format !== 'pdf') {
      try {
        buffer = (await convertToEpub(file.name, buffer, format)).epub;
      } catch (err) {
        console.error('Помилка перетворення книжки:', err);
        const msg = err instanceof Error ? err.message : String(err);
        window.alert(
          (locale === 'uk' ? `Не вдалося додати книжку (${FORMAT_NAMES[format]}):\n` : `Could not add the book (${FORMAT_NAMES[format]}):\n`) + msg
        );
        resetInput();
        return;
      }
    }
    let title = fallbackTitle;
    let author = locale === 'uk' ? 'Невідомий автор' : 'Unknown Author';
    let coverDataUrl: string | undefined = undefined;
    let spineColor = '#162238';
    let estimatedPages = 350;

    if (isPdfBuffer(buffer)) {
      try {
        // pdf.js важкий — вантажимо лише коли справді додають PDF
        const { readPdfMeta } = await import('./shelf3d/pdfPages');
        const meta = await readPdfMeta(buffer);
        if (meta.title) title = meta.title;
        if (meta.author) author = meta.author;
        estimatedPages = Math.max(20, meta.pageCount);
        if (meta.coverDataUrl) {
          coverDataUrl = meta.coverDataUrl;
          spineColor = await extractDominantCoverColor(coverDataUrl);
        }
      } catch (err) {
        console.warn('Не вдалося прочитати PDF:', err);
      }
    } else try {
      const epub = ePub(buffer);
      await epub.ready;
      
      const meta = (await epub.loaded.metadata) as any;
      if (meta?.title) title = meta.title.trim();
      if (meta?.creator) author = meta.creator.trim();

      const spineItems = (epub.spine as any)?.spineItems?.length || 20;
      const uncompressedEstimatedBytes = buffer.byteLength * 2.6;
      estimatedPages = Math.max(100, Math.round(uncompressedEstimatedBytes / 1800 + spineItems * 5));

      try {
        const coverUrl = await epub.coverUrl();
        if (coverUrl) {
          const res = await fetch(coverUrl);
          const blob = await res.blob();
          coverDataUrl = await new Promise<string>((resolve) => {
            const reader = new FileReader();
            reader.onloadend = () => resolve(reader.result as string);
            reader.readAsDataURL(blob);
          });

          spineColor = await extractDominantCoverColor(coverDataUrl);
        }
      } catch (covErr) {
        console.warn('Не вдалося витягнути обкладинку:', covErr);
      }

      epub.destroy();
    } catch (err) {
      console.warn('Не вдалося прочитати метадані EPUB:', err);
    }

    const spineRatio = calculateSpineRatio(estimatedPages);
    const spineDataUrl = generateSpineTexture(title, author, spineColor, spineRatio);

    let targetRow = pendingTargetSlot.current?.row;
    let targetCol = pendingTargetSlot.current?.col;
    if (targetRow === undefined || targetCol === undefined) {
      // «Додати книжку» без вибраного місця: перше вільне згори донизу (повна шафа сама розшириться)
      const ratios = new Map(books.map((b) => [b.uuid, (b as any).spineRatio || 0.18]));
      const spot = closet ? findSpotForNewBook(layoutCloset(books, ratios, closet), spineWidth(spineRatio)) : null;
      targetRow = spot?.row ?? 0;
      targetCol = spot?.sectionId ?? 0;
    }

    const booksInSlot = books.filter((b) => (b.shelf_row ?? 0) === targetRow && (b.shelf_col ?? 0) === targetCol);
    const nextPosition = booksInSlot.reduce((m, b) => Math.max(m, b.shelf_position ?? 0), -1) + 1;

    const newBook: BookRecord = {
      uuid: uuidv4(),
      title: title,
      author: author,
      coverUrl: coverDataUrl,
      spineUrl: spineDataUrl,
      spineColor: spineColor,
      spineRatio: spineRatio,
      edgeColor: undefined,
      pageCount: estimatedPages,
      progress: 0,
      lastRead: new Date(),
      shelf_row: targetRow,
      shelf_col: targetCol,
      shelf_position: nextPosition,
    };

    // Сам файл — в окремій таблиці: шелф читає books цілком і не має тягнути за собою мегабайти
    await db.transaction('rw', db.books, db.bookData, async () => {
      await db.bookData.put({ uuid: newBook.uuid, fileData: buffer });
      await db.books.add(newBook);
    });
    pendingTargetSlot.current = null;
    if (fileInputRef.current) fileInputRef.current.value = '';
    await fetchLocalBooks();
  };

  const handleOpenEdit = async (bookUuid: string) => {
    const book = await db.books.where('uuid').equals(bookUuid).first();
    if (book) {
      setEditingBook(book);
      setEditTitle(book.title);
      setEditAuthor(book.author);
      setEditColor(book.spineColor || '#162238');
      setEditCover(book.coverUrl);
      setEditRatio(book.spineRatio || 0.18);
      setEditEdgeColor(book.edgeColor || undefined);
    }
  };

  const handleCustomCoverUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onloadend = async () => {
      const dataUrl = reader.result as string;
      setEditCover(dataUrl);
      const newColor = await extractDominantCoverColor(dataUrl);
      setEditColor(newColor);
    };
    reader.readAsDataURL(file);
  };

  const handleSaveEdit = async () => {
    if (!editingBook || !editingBook.id) return;

    const newTitle = editTitle.trim() || editingBook.title;
    const newAuthor = editAuthor.trim() || editingBook.author;
    const newColor = editColor;
    const newSpineUrl = generateSpineTexture(newTitle, newAuthor, newColor, editRatio);

    await db.books.update(editingBook.id, {
      title: newTitle,
      author: newAuthor,
      spineColor: newColor,
      spineUrl: newSpineUrl,
      spineRatio: editRatio,
      coverUrl: editCover,
      edgeColor: editEdgeColor || undefined,
    });

    setEditingBook(null);
    await fetchLocalBooks();
  };

  const handleDeleteBook = async (bookUuid: string) => {
    const confirmMsg = t?.shelf?.confirmRemove || 'Видалити книгу з бібліотеки?';
    if (!window.confirm(confirmMsg)) return;
    const item = await db.books.where('uuid').equals(bookUuid).first();
    if (item && item.id) {
      const id = item.id;
      await db.transaction('rw', db.books, db.bookData, async () => {
        await db.books.delete(id);
        await db.bookData.delete(bookUuid);
      });
      await fetchLocalBooks();
    }
  };

  const handleProgressChange = useCallback((bookUuid: string, progress: number) => {
    setBookProgressMap((prev) => {
      const next = new Map(prev);
      next.set(bookUuid, {
        reading_progress: progress,
        is_completed: progress >= 100,
        last_read_at: new Date().toISOString(),
      } as any);
      return next;
    });
  }, []);

  const handleReadingStateChange = useCallback(
    (isReading: boolean) => {
      setIsReadingMode(isReading);
      if (!isReading) {
        fetchLocalBooks();
      }
    },
    [fetchLocalBooks]
  );

  return (
    <div className="bookshelf-container">
      <input
        ref={fileInputRef}
        type="file"
        accept={SUPPORTED_ACCEPT}
        onChange={handleFileSelect}
        style={{ display: 'none' }}
      />

      <div className="bookshelf-wall closet-mode">
        <div className="shelf-content">
          <Suspense
            fallback={
              <div className="closet-suspense">
                <div className="processing-spinner" />
              </div>
            }
          >
            {closet && (
            <BookShelf3D
              books={books}
              closet={closet}
              onClosetChange={handleClosetChange}
              wallpaper={wallpaper}
              shelfTheme={shelfTheme}
              loading={loading}
              showProgress={true}
              progressMap={bookProgressMap}
              translationProgress={new Map()}
              currentUserId={1}
              isModalOpen={!!editingBook || aboutOpen || shortcutsOpen || whatsNewOpen}
              onRead={onSelectBook || (() => {})}
              onDelete={handleDeleteBook}
              onEdit={handleOpenEdit}
              onMoveBook={handleMoveBook}
              onUploadToSlot={handleUploadToSlot}
              onReadingStateChange={handleReadingStateChange}
              onProgressChange={handleProgressChange}
            />
            )}
          </Suspense>

          {/* Плаваючий док — видимий на полиці, ховається суто під час читання або модалки */}
          {!isReadingMode && !editingBook && !aboutOpen && !shortcutsOpen && !whatsNewOpen && (
            <div ref={dockRef} className="shelf-actions shelf-actions--floating">
              <button
                type="button"
                onClick={() => {
                  pendingTargetSlot.current = null;
                  fileInputRef.current?.click();
                }}
                style={{
                  background: 'rgba(255, 244, 228, 0.15)',
                  color: '#fff',
                  border: '1px solid rgba(255, 244, 228, 0.3)',
                  padding: '6px 14px',
                  borderRadius: '10px',
                  cursor: 'pointer',
                  fontSize: '12px',
                  fontWeight: 600,
                  display: 'flex',
                  alignItems: 'center',
                  gap: '6px',
                }}
              >
                <span>+</span>
                <span>{t?.shelf?.addBook || 'Додати книгу'}</span>
              </button>

              {/* Теми полиці */}
              <div className="shelf-menu-wrapper">
                <button
                  type="button"
                  className="shelf-theme-btn"
                  title={t?.shelf?.theme || 'Тема'}
                  aria-label={t?.shelf?.theme || 'Тема'}
                  onClick={() => setOpenDockMenu(openDockMenu === 'theme' ? null : 'theme')}
                >
                  <span
                    className="shelf-theme-dot"
                    style={{ background: getShelfTheme(shelfTheme).swatch }}
                  />
                </button>
                {openDockMenu === 'theme' && (
                  <div className="shelf-theme-dropdown dock-menu">
                    {SHELF_THEMES.map((th) => {
                      const isActive = shelfTheme === th.id;
                      return (
                        <button
                          key={th.id}
                          type="button"
                          className={isActive ? 'shelf-theme-option active' : 'shelf-theme-option'}
                          onClick={() => handleShelfTheme(th.id)}
                        >
                          <span
                            className="shelf-theme-dot"
                            style={{ background: th.swatch }}
                          />
                          <span>{t?.closet?.shelfThemeNames?.[th.id] || th.id}</span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Шпалери на стіні за шафою */}
              <div className="shelf-menu-wrapper">
                <button
                  type="button"
                  className="shelf-theme-btn"
                  title={t?.shelf?.wallpaper || 'Шпалери'}
                  aria-label={t?.shelf?.wallpaper || 'Шпалери'}
                  onClick={() => setOpenDockMenu(openDockMenu === 'wallpaper' ? null : 'wallpaper')}
                >
                  <span className="shelf-wallpaper-dot" style={{ background: getWallpaper(wallpaper).swatch }} />
                </button>
                {openDockMenu === 'wallpaper' && (
                  <div className="shelf-wallpaper-dropdown dock-menu" role="menu">
                    <div className="shelf-wallpaper-title">{t?.shelf?.wallpaper || 'Шпалери'}</div>
                    <div className="shelf-wallpaper-grid">
                      {WALLPAPERS.map((w) => (
                        <button
                          key={w.id}
                          type="button"
                          role="menuitemradio"
                          aria-checked={wallpaper === w.id}
                          className={wallpaper === w.id ? 'shelf-wallpaper-option active' : 'shelf-wallpaper-option'}
                          onClick={() => handleWallpaper(w.id)}
                          title={locale === 'uk' ? w.names.uk : w.names.en}
                        >
                          <span
                            className="shelf-wallpaper-thumb"
                            style={{ backgroundImage: wallpaperThumbs.has(w.id) ? `url(${wallpaperThumbs.get(w.id)})` : undefined, backgroundColor: w.swatch }}
                          />
                          <span className="shelf-wallpaper-name">{locale === 'uk' ? w.names.uk : w.names.en}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* Мова */}
              <div className="shelf-help-wrapper shelf-menu-wrapper">
                <button
                  type="button"
                  className={updateReady ? 'shelf-help-btn has-update' : 'shelf-help-btn'}
                  onClick={() => setOpenDockMenu(openDockMenu === 'help' ? null : 'help')}
                  title={
                    updateReady
                      ? `${t?.shelf?.help || 'Мова'} · ${t?.about?.updateBadge || 'Є оновлення'}`
                      : t?.shelf?.help || 'Мова'
                  }
                >
                  <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor">
                    <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm1 17h-2v-2h2v2zm2.07-7.75l-.9.92C13.45 12.9 13 13.5 13 15h-2v-.5c0-1.1.45-2.1 1.17-2.83l1.24-1.26c.37-.36.59-.86.59-1.41 0-1.1-.9-2-2-2s-2 .9-2 2H8c0-2.21 1.79-4 4-4s4 1.79 4 4c0 .88-.36 1.68-.93 2.25z" />
                  </svg>
                </button>
                {openDockMenu === 'help' && (
                  <div className="shelf-help-dropdown dock-menu">
                    <button
                      type="button"
                      className="shelf-help-item shelf-help-item-btn"
                      onClick={() => {
                        setLocale(locale === 'uk' ? 'en' : 'uk');
                        setOpenDockMenu(null);
                      }}
                      style={{ display: 'flex', alignItems: 'center', gap: '8px' }}
                    >
                      {locale === 'uk' ? (
                        <>
                          <svg width="18" height="13" viewBox="0 0 60 30" style={{ borderRadius: '2px', overflow: 'hidden', flexShrink: 0, boxShadow: '0 1px 3px rgba(0,0,0,0.4)' }}>
                            <clipPath id="s">
                              <path d="M0,0 v30 h60 v-30 z"/>
                            </clipPath>
                            <clipPath id="t">
                              <path d="M30,15 h30 v15 z v15 h-30 z h-30 v-15 z v-15 h30 z"/>
                            </clipPath>
                            <g clipPath="url(#s)">
                              <path d="M0,0 v30 h60 v-30 z" fill="#012169"/>
                              <path d="M0,0 L60,30 M60,0 L0,30" stroke="#fff" strokeWidth="6"/>
                              <path d="M0,0 L60,30 M60,0 L0,30" clipPath="url(#t)" stroke="#C8102E" strokeWidth="4"/>
                              <path d="M30,0 v30 M0,15 h60" stroke="#fff" strokeWidth="10"/>
                              <path d="M30,0 v30 M0,15 h60" stroke="#C8102E" strokeWidth="6"/>
                            </g>
                          </svg>
                          <span>English</span>
                        </>
                      ) : (
                        <>
                          <svg width="18" height="13" viewBox="0 0 18 13" style={{ borderRadius: '2px', overflow: 'hidden', flexShrink: 0, boxShadow: '0 1px 3px rgba(0,0,0,0.4)' }}>
                            <rect width="18" height="6.5" fill="#0057B7" />
                            <rect y="6.5" width="18" height="6.5" fill="#FFD700" />
                          </svg>
                          <span>Українська</span>
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      className="shelf-help-item shelf-help-item-btn"
                      onClick={() => {
                        setShortcutsOpen(true);
                        setOpenDockMenu(null);
                      }}
                    >
                      <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true" style={{ flexShrink: 0 }}>
                        <path d="M20 5H4a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2zm-9 3h2v2h-2V8zm0 3h2v2h-2v-2zM8 8h2v2H8V8zm0 3h2v2H8v-2zm-1 2H5v-2h2v2zm0-3H5V8h2v2zm9 7H8v-2h8v2zm0-4h-2v-2h2v2zm0-3h-2V8h2v2zm3 3h-2v-2h2v2zm0-3h-2V8h2v2z" />
                      </svg>
                      <span>{t?.shortcuts?.menuItem || 'Клавіші й жести'}</span>
                    </button>
                    <button
                      type="button"
                      className="shelf-help-item shelf-help-item-btn"
                      onClick={() => {
                        setAboutOpen(true);
                        setOpenDockMenu(null);
                      }}
                    >
                      <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true" style={{ flexShrink: 0 }}>
                        <path d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm1 15h-2v-6h2v6zm0-8h-2V7h2v2z" />
                      </svg>
                      <span>{t?.about?.menuItem || 'Про програму'}</span>
                      {updateReady && <span className="shelf-help-badge">{t?.about?.updateBadge || 'Є оновлення'}</span>}
                    </button>
                  </div>
                )}
              </div>

              <span className="closet-dock-hint">
                {t?.shelf?.dockHint || 'Затисніть для перетягування книги • Скрол для наближення'}
              </span>
            </div>
          )}
        </div>
      </div>

      {/* Модальне вікно редагування в стилі бланка Ovid */}
      {editingBook && (
        <div className="upload-modal-overlay" {...editBackdrop}>
          <div className="uf-doc" onClick={(e) => e.stopPropagation()}>
            <div className="uf-form-no">
              {t?.editModal?.formNo || 'КАРТКА КНИГИ'} <small>· {t?.editModal?.formKind || 'РЕДАГУВАННЯ'}</small>
            </div>

            {/* Назва книги */}
            <div style={{ marginBottom: '14px' }}>
              <div className="uf-print">{t?.editModal?.titleField || 'НАЗВА'}</div>
              <input
                type="text"
                value={editTitle}
                onChange={(e) => setEditTitle(e.target.value)}
                style={{
                  width: '100%',
                  background: 'transparent',
                  border: 'none',
                  borderBottom: '1.5px solid rgba(43, 36, 26, 0.65)',
                  fontFamily: 'inherit',
                  fontSize: '16px',
                  fontStyle: 'italic',
                  fontWeight: 600,
                  color: '#2b241a',
                  padding: '4px 0',
                  outline: 'none',
                  caretColor: '#b4533c',
                  boxSizing: 'border-box',
                }}
              />
            </div>

            {/* Автор книги */}
            <div style={{ marginBottom: '14px' }}>
              <div className="uf-print">{t?.editModal?.authorField || 'АВТОР'}</div>
              <input
                type="text"
                value={editAuthor}
                onChange={(e) => setEditAuthor(e.target.value)}
                style={{
                  width: '100%',
                  background: 'transparent',
                  border: 'none',
                  borderBottom: '1.5px solid rgba(43, 36, 26, 0.65)',
                  fontFamily: 'inherit',
                  fontSize: '15px',
                  fontStyle: 'italic',
                  color: '#2b241a',
                  padding: '4px 0',
                  outline: 'none',
                  caretColor: '#b4533c',
                  boxSizing: 'border-box',
                }}
              />
            </div>

            {/* Повзунок товщини */}
            <div style={{ marginBottom: '14px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '4px' }}>
                <span className="uf-print">{t?.editModal?.thicknessField || 'ТОВЩИНА'}</span>
                <span style={{ fontSize: '12px', color: '#625a41', fontStyle: 'italic' }}>
                  {editRatio > 0.25 ? (t?.editModal?.thicknessThick || 'Товстий том') : editRatio > 0.15 ? (t?.editModal?.thicknessNormal || 'Стандартна') : (t?.editModal?.thicknessThin || 'Тонка')}
                </span>
              </div>
              <input
                type="range"
                min="0.09"
                max="0.32"
                step="0.01"
                value={editRatio}
                onChange={(e) => setEditRatio(parseFloat(e.target.value))}
                style={{ width: '100%', accentColor: '#2b241a', cursor: 'pointer' }}
              />
            </div>

            {/* Колір корінця */}
            <div style={{ marginBottom: '14px' }}>
              <div className="uf-print">{t?.editModal?.colorField || 'КОЛІР ПАЛІТУРКИ'}</div>
              <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
                {PRESET_SPINE_COLORS.map((col) => (
                  <div
                    key={col.hex}
                    onClick={() => setEditColor(col.hex)}
                    style={{
                      width: '24px',
                      height: '24px',
                      borderRadius: '50%',
                      background: col.hex,
                      cursor: 'pointer',
                      border: editColor === col.hex ? '2.5px solid #d4af37' : '1px solid rgba(0,0,0,0.3)',
                      boxShadow: editColor === col.hex ? '0 0 6px rgba(212,175,55,0.8)' : '0 1px 3px rgba(0,0,0,0.2)',
                      transition: 'transform 0.15s ease',
                    }}
                    title={col.name}
                  />
                ))}
                <input
                  type="color"
                  value={editColor}
                  onChange={(e) => setEditColor(e.target.value)}
                  style={{
                    width: '26px',
                    height: '26px',
                    border: 'none',
                    background: 'transparent',
                    cursor: 'pointer',
                    padding: 0,
                  }}
                  title={t?.editModal?.customColor || 'Свій колір'}
                />
              </div>
            </div>

            {/* Кольоровий зріз */}
            <div style={{ marginBottom: '14px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
                <span className="uf-print">{t?.editModal?.sprayedEdgesField || 'КОЛЬОРОВИЙ ЗРІЗ'}</span>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <button
                    type="button"
                    onClick={() => setEditEdgeColor(editColor)}
                    style={{
                      background: 'transparent',
                      border: 'none',
                      color: '#2b241a',
                      fontSize: '11px',
                      fontWeight: 600,
                      cursor: 'pointer',
                      textDecoration: 'underline',
                      textUnderlineOffset: '2px',
                      padding: 0,
                    }}
                  >
                    {t?.editModal?.matchSpine || 'У тон корінця'}
                  </button>
                  <span style={{ color: 'rgba(43,36,26,0.35)', fontSize: '10px' }}>•</span>
                  <button
                    type="button"
                    onClick={() => setEditEdgeColor(undefined)}
                    style={{
                      background: 'transparent',
                      border: 'none',
                      color: '#b4533c',
                      fontSize: '11px',
                      fontWeight: 600,
                      cursor: 'pointer',
                      textDecoration: 'underline',
                      textUnderlineOffset: '2px',
                      padding: 0,
                    }}
                  >
                    {t?.editModal?.resetEdges || 'Оригінальний папір'}
                  </button>
                </div>
              </div>
              <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
                {PRESET_EDGE_COLORS.map((col) => (
                  <div
                    key={col.hex}
                    onClick={() => setEditEdgeColor(col.hex)}
                    style={{
                      width: '24px',
                      height: '24px',
                      borderRadius: '5px',
                      background: col.hex,
                      cursor: 'pointer',
                      border: editEdgeColor === col.hex ? '2.5px solid #2b241a' : '1px solid rgba(0,0,0,0.25)',
                      boxShadow: editEdgeColor === col.hex ? '0 2px 6px rgba(0,0,0,0.35)' : '0 1px 3px rgba(0,0,0,0.2)',
                    }}
                  />
                ))}
                <input
                  type="color"
                  value={editEdgeColor || editColor}
                  onChange={(e) => setEditEdgeColor(e.target.value)}
                  style={{
                    width: '26px',
                    height: '26px',
                    border: 'none',
                    background: 'transparent',
                    cursor: 'pointer',
                    padding: 0,
                  }}
                  title={t?.editModal?.customEdgeColor || 'Свій колір зрізу'}
                />
              </div>
            </div>

            {/* Обкладинка */}
            <div style={{ marginBottom: '20px' }}>
              <div className="uf-print">{t?.editModal?.coverField || 'ОБКЛАДИНКА'}</div>
              <div style={{ display: 'flex', gap: '12px', alignItems: 'center' }}>
                {editCover && (
                  <img
                    src={editCover}
                    alt="Cover preview"
                    style={{ width: '40px', height: '58px', objectFit: 'cover', borderRadius: '4px', boxShadow: '0 3px 8px rgba(0,0,0,0.3)' }}
                  />
                )}
                <button
                  type="button"
                  onClick={() => coverInputRef.current?.click()}
                  style={{
                    background: 'rgba(43,36,26,0.06)',
                    border: '1.5px dashed rgba(43,36,26,0.35)',
                    padding: '8px 14px',
                    borderRadius: '6px',
                    cursor: 'pointer',
                    fontFamily: 'inherit',
                    fontSize: '12.5px',
                    fontWeight: 600,
                    color: '#2b241a',
                  }}
                >
                  {editCover ? (t?.editModal?.changeCover || 'Замінити зображення...') : (t?.editModal?.addCover || '+ Додати зображення')}
                </button>
                <input
                  ref={coverInputRef}
                  type="file"
                  accept="image/*"
                  onChange={handleCustomCoverUpload}
                  style={{ display: 'none' }}
                />
              </div>
            </div>

            {/* Кнопки дій */}
            <div className="uf-actions">
              <button type="button" className="uf-btn-primary" onClick={handleSaveEdit}>
                {t?.editModal?.saveBtn || 'Зберегти зміни'}
              </button>
              <button type="button" className="uf-btn-quiet-paper" onClick={() => setEditingBook(null)}>
                {t?.editModal?.cancelBtn || 'Скасувати'}
              </button>
            </div>
            <div className="uf-hole" />
          </div>
        </div>
      )}

      <AboutDialog open={aboutOpen} onClose={() => setAboutOpen(false)} />
      <ShortcutsDialog open={shortcutsOpen} onClose={closeShortcuts} />
      <WhatsNewDialog open={whatsNewOpen} onClose={closeWhatsNew} />
    </div>
  );
};

export default BookShelf;