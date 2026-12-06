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
import { ParcelSlip, type SlipBook, type SlipView } from './ParcelSlip';
import { exportParcel, parcelFileName } from '../backup/parcel';
import { BACKUP_EXT, BackupError, importLibrary, planImport, readBackup, type BackupContents, type ImportPlan, type ImportResult } from '../backup/libraryBackup';
import { PARCEL_EXT } from '../backup/parcel';
import { BackupDialog } from './BackupDialog';
import { loadAppInfo } from '../about/aboutInfo';
import { downloadBlob } from '../utils/downloadBlob';
import type { ParcelView } from './shelf3d/BookShelf3D';
import { boxSizeFor, type ParcelStage } from './shelf3d/parcelMotion';
import type { StampApi, StampCursor } from './shelf3d/ParcelBox3D';
import { isDestination, isPostage, isService, onePerBoxSheet, stampById, type StampSheetId, type StampTexts } from './shelf3d/parcelStamps';
import { DEFAULT_PLACEMENT, MAX_STAMPS, clampOnFace, sanitizeStamps, type PlacedStamp } from './shelf3d/stampPlacement';
import { StampAlbum, StampKeys, StampStage } from './StampMode';
import { destinationOf, parcelWeightKg, serviceOf, weightPaid } from './shelf3d/parcelPostage';
import { ShortcutsDialog } from './shortcuts/ShortcutsDialog';
import { ControlsDialog } from './ControlsDialog';
import { WhatsNewDialog } from './whatsNew/WhatsNewDialog';
import { WHATS_NEW_SEEN_KEY, WHATS_NEW_VERSION, whatsNewOnStart } from './whatsNew/whatsNew';
import { useUpdateState } from '../updates/useUpdateState';
import { hasUpdateToInstall, shouldPromptUpdate, UPDATE_PROMPTED_KEY } from '../updates/updateState';
import { UpdatePrompt } from '../updates/UpdatePrompt';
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
import { shelfTabTips } from './shelf3d/bookmarks';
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

/** Посилка: збираємо (out) чи отримали (in); boxDone — коробка вже поїхала/зникла, лишилась накладна */
type OutgoingParcel = {
  kind: 'out';
  stage: ParcelStage;
  items: string[];
  to: string;
  withNotes: boolean;
  busy: boolean;
  file?: string;
  boxDone?: boolean;
  /** Розмір коробки (BOX_SIZES): стос не вліз — узяли більшу; її й показуємо знову, якщо полицю перемальовано */
  boxSize?: number;
  /** Щойно не закрилась — на накладній «Не влазить — беремо більшу коробку…» */
  bigger?: boolean;
  /** Наліплені марки (звична — з першого закривання; далі людина ліпить і знімає сама) */
  stamps?: PlacedStamp[];
};

/** Марка «в руці» в режимі марок; origin — звідки її взяли з коробки (правий клік чи Esc повертає її туди) */
type HeldStamp = { id: string; rot: number; origin?: { stamp: PlacedStamp; index: number } };

const stampSizeOf = (id: string): readonly [number, number] => (stampById(id) ?? stampById(DEFAULT_PLACEMENT.id)!).size;
type IncomingParcel = { kind: 'in'; stage: ParcelStage; contents: BackupContents; plan: ImportPlan; added?: number; boxDone?: boolean };
type ParcelState = OutgoingParcel | IncomingParcel | { kind: 'error'; message: string; receiving: boolean };

const isParcelFile = (file: File) => file.name.toLowerCase().endsWith(`.${PARCEL_EXT}`);
const isBackupFile = (file: File) => file.name.toLowerCase().endsWith(`.${BACKUP_EXT}`);
const newOutgoing = (items: string[]): OutgoingParcel => ({ kind: 'out', stage: 'pack', items, to: '', withNotes: false, busy: false });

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
  // «Резервна копія» (меню «?»); backupFile — копія .ovbak, перетягнута у вікно
  const [backupOpen, setBackupOpen] = useState(false);
  const [backupFile, setBackupFile] = useState<File | null>(null);
  const closeBackup = useCallback(() => {
    setBackupOpen(false);
    setBackupFile(null);
  }, []);
  // Посилка з книжками: «Поділитись» у доці — коробка в 3D і накладна; «Отримати посилку» в меню «?» (чи файл .ovd,
  // перетягнутий у вікно) — коробка приїжджає, розпаковується, книжки вилітають на полицю
  const [parcel, setParcel] = useState<ParcelState | null>(null);
  const [arrivals, setArrivals] = useState<ReadonlySet<string>>(() => new Set());
  // Режим марок (на кроці «Кому»): коробка велика посередині, альбом марок на місці накладної
  const [stampMode, setStampMode] = useState(false);
  const [stampSheet, setStampSheet] = useState<StampSheetId>('travel');
  const [heldStamp, setHeldStamp] = useState<HeldStamp | null>(null);
  const [removingStamps, setRemovingStamps] = useState(false);
  /** Обертання закритої коробки (Q/E), у чвертях оберту */
  const [boxTurn, setBoxTurn] = useState(0);
  const stampCursor = useRef<StampCursor>({ x: 0, y: 0, inside: false, held: null, removing: false, over: false, hot: false });
  const stampApi = useRef<StampApi | null>(null);
  const parcelFileRef = useRef<HTMLInputElement>(null);
  // накладна: шафа відсувається праворуч від її колонки (CameraRig міряє правий край)
  const parcelSlipRef = useRef<HTMLDivElement>(null);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const closeShortcuts = useCallback(() => setShortcutsOpen(false), []);
  // «Налаштування» (меню «?», а під час читання — «⋮»): клавіші читання, огляд книжки
  const [controlsOpen, setControlsOpen] = useState(false);
  const openControls = useCallback(() => setControlsOpen(true), []);
  const closeControls = useCallback(() => setControlsOpen(false), []);
  // «Що нового» — один раз після оновлення (див. whatsNewOnStart)
  const [whatsNewOpen, setWhatsNewOpen] = useState(false);
  const closeWhatsNew = useCallback(() => setWhatsNewOpen(false), []);
  const whatsNewChecked = useRef(false);
  // Автооновлення: зелена лампочка на кнопці «?», коли знайдено нову версію; один раз на версію — вікно з
  // «Оновити / Пізніше». Оновлює людина сама — у вікні чи в «Про програму».
  const { state: updateState, check: checkUpdate, download: downloadUpdate, install: installUpdate } = useUpdateState();
  const updateReady = hasUpdateToInstall(updateState);
  const [updatePromptOpen, setUpdatePromptOpen] = useState(false);
  const closeUpdatePrompt = useCallback(() => setUpdatePromptOpen(false), []);
  const openWhatsNewFromAbout = useCallback(() => {
    setAboutOpen(false);
    setWhatsNewOpen(true);
  }, []);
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
  const [editHideTabs, setEditHideTabs] = useState(false);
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
      if (editingBook || aboutOpen || whatsNewOpen || updatePromptOpen || controlsOpen || backupOpen) return;
      setOpenDockMenu(null);
      setShortcutsOpen((open) => !open);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [editingBook, aboutOpen, whatsNewOpen, updatePromptOpen, controlsOpen, backupOpen]);

  // Вікно оновлення: лише раз на знайдену версію і лише на полиці, коли нічого іншого не відкрито
  useEffect(() => {
    if (updatePromptOpen) {
      // Повторна перевірка нічого не знайшла — вікну більше нічого сказати
      if (updateState.status === 'idle' || updateState.status === 'not-available' || updateState.status === 'disabled') {
        setUpdatePromptOpen(false);
      }
      return;
    }
    const busy = isReadingMode || !!editingBook || aboutOpen || !!parcel || shortcutsOpen || whatsNewOpen || controlsOpen || backupOpen;
    let prompted: string | null = null;
    try {
      prompted = localStorage.getItem(UPDATE_PROMPTED_KEY);
    } catch {
      /* сховище недоступне */
    }
    if (!shouldPromptUpdate(updateState, prompted, busy)) return;
    try {
      localStorage.setItem(UPDATE_PROMPTED_KEY, updateState.version as string);
    } catch {
      /* без сховища вікно з'явиться й наступного запуску — не біда */
    }
    setUpdatePromptOpen(true);
  }, [updateState, updatePromptOpen, isReadingMode, editingBook, aboutOpen, parcel, shortcutsOpen, whatsNewOpen, controlsOpen, backupOpen]);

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
        // Кінчики закладок на боковому зрізі (якщо в картці їх не сховали)
        bookmarkTips: rec.hideBookmarkTabs ? [] : shelfTabTips(rec.bookmarks, rec.pageCount),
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
      setEditHideTabs(!!book.hideBookmarkTabs);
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
      hideBookmarkTabs: editHideTabs || undefined,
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
      await db.transaction('rw', db.books, db.bookData, db.annotations, async () => {
        await db.books.delete(id);
        await db.bookData.delete(bookUuid);
        // позначки читача в цій книжці теж ідуть разом із нею
        await db.annotations.where('bookUuid').equals(bookUuid).delete();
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

  // ── Посилка з книжками ──
  /** «Поділитись»: відкрита коробка; якщо посилку вже збирають чи отримують — лишаємо як є */
  const startParcel = useCallback(() => {
    setOpenDockMenu(null);
    setParcel((cur) => (cur && cur.kind !== 'error' && !cur.boxDone && cur.stage !== 'gone' ? cur : newOutgoing([])));
  }, []);

  /** Клік коліщатком по книжці чи «+ У посилку»: покласти в коробку (вона з'явиться) або вийняти */
  const toggleParcelBook = useCallback((uuid: string) => {
    setParcel((cur) => {
      if (!cur || cur.kind === 'error' || cur.boxDone || cur.stage === 'gone') return newOutgoing([uuid]);
      if (cur.kind !== 'out' || cur.stage !== 'pack') return cur;
      return { ...cur, items: cur.items.includes(uuid) ? cur.items.filter((u) => u !== uuid) : [...cur.items, uuid] };
    });
  }, []);

  const parcelErrorText = useCallback(
    (e: unknown): string => {
      const p = t.parcel;
      if (e instanceof BackupError) {
        if (e.code === 'not-backup') return p.errNotParcel;
        if (e.code === 'newer') return p.errNewer;
        if (e.code === 'too-big') return p.errTooBig;
        return p.errCorrupt;
      }
      return p.errFailed(e instanceof Error ? e.message : String(e));
    },
    [t]
  );

  /** «Надіслати»: файл посилки «Посилка — Оля.ovd» (вікно «Зберегти як»), штемпель — і коробка їде */
  const sendParcel = async () => {
    const cur = parcel;
    if (!cur || cur.kind !== 'out' || cur.busy || cur.items.length === 0) return;
    // за вагою не оплачено — не їде
    if (weightPaid(cur.stamps ?? []) < parcelWeight) return;
    setParcel({ ...cur, busy: true });
    try {
      const info = await loadAppInfo();
      const { blob } = await exportParcel(cur.items, { to: cur.to, withNotes: cur.withNotes, app: info.version, stamps: cur.stamps ?? [DEFAULT_PLACEMENT] });
      const file = parcelFileName(t.parcel.fileNamePrefix, cur.to);
      downloadBlob(blob, file);
      setParcel((p) => (p && p.kind === 'out' ? { ...p, busy: false, stage: 'send', file } : p));
    } catch (e) {
      setParcel({ kind: 'error', message: parcelErrorText(e), receiving: false });
    }
  };

  /** Отримати: файл .ovd (меню «?» чи перетягнутий у вікно) — закрита коробка приїжджає з накладною */
  const receiveParcel = async (file: File) => {
    setOpenDockMenu(null);
    try {
      const contents = await readBackup(file);
      // копію (навіть перейменовану на .ovd) як посилку не імпортуємо — кажемо, де її відновити
      if (!contents.library.parcel) {
        setParcel({ kind: 'error', message: t.parcel.errIsBackup, receiving: true });
        return;
      }
      const plan = await planImport(contents);
      setParcel({ kind: 'in', stage: 'arrive', contents, plan });
    } catch (e) {
      setParcel({ kind: 'error', message: parcelErrorText(e), receiving: true });
    }
  };

  /** Книжки з посилки — на вільні місця шафи, як нові (місця з чужої шафи посилка не везе) */
  const placeArrived = async (uuids: string[]) => {
    if (!closet || uuids.length === 0) return;
    const placed: any[] = books.map((b) => ({ ...b }));
    const ratios = new Map<string, number>(placed.map((b) => [b.uuid, b.spineRatio || 0.18]));
    for (const uuid of uuids) {
      const rec = await db.books.where('uuid').equals(uuid).first();
      if (!rec || rec.id == null) continue;
      const ratio = rec.spineRatio || (rec.pageCount ? calculateSpineRatio(rec.pageCount) : 0.18);
      ratios.set(uuid, ratio);
      const spot = findSpotForNewBook(layoutCloset(placed, ratios, closet), spineWidth(ratio));
      const row = spot?.row ?? 0;
      const col = spot?.sectionId ?? 0;
      const position = placed.filter((b) => (b.shelf_row ?? 0) === row && (b.shelf_col ?? 0) === col).reduce((m, b) => Math.max(m, b.shelf_position ?? 0), -1) + 1;
      await db.books.update(rec.id, { shelf_row: row, shelf_col: col, shelf_position: position });
      placed.push({ uuid, spineRatio: ratio, shelf_row: row, shelf_col: col, shelf_position: position, status: 'completed' });
    }
  };

  /**
   * Відновити з повної копії: у порожню шафу — як було в копії (шафа й місця книжок з неї), у непорожню — нові книжки
   * на вільні місця, як із посилки
   */
  const restoreBackup = async (contents: BackupContents): Promise<ImportResult> => {
    const before = new Set((await db.books.toArray()).map((b) => b.uuid));
    const result = await importLibrary(contents);
    if (!result.closet) {
      const after = new Set((await db.books.toArray()).map((b) => b.uuid));
      await placeArrived(contents.library.books.map((b) => b.uuid).filter((u) => !before.has(u) && after.has(u)));
    }
    await fetchLocalBooks();
    return result;
  };

  /** Коробку відкрито: книжки — на полицю (вилітають із коробки), трохи згодом коробка йде */
  const unpackParcel = async (cur: IncomingParcel) => {
    try {
      const before = new Set((await db.books.toArray()).map((b) => b.uuid));
      const result = await importLibrary(cur.contents);
      const after = new Set((await db.books.toArray()).map((b) => b.uuid));
      const arrived = cur.contents.library.books.map((b) => b.uuid).filter((u) => !before.has(u) && after.has(u));
      await placeArrived(arrived);
      setArrivals(new Set(arrived));
      await fetchLocalBooks();
      setParcel((p) => (p && p.kind === 'in' ? { ...p, added: result.added } : p));
      window.setTimeout(() => setParcel((p) => (p && p.kind === 'in' && p.stage === 'unpack' ? { ...p, stage: 'gone' } : p)), 1700);
      window.setTimeout(() => setArrivals(new Set()), 3000);
    } catch (e) {
      setParcel({ kind: 'error', message: parcelErrorText(e), receiving: true });
    }
  };
  const unpackRef = useRef(unpackParcel);
  unpackRef.current = unpackParcel;

  /** Коробка дограла свій етап */
  const onParcelStageDone = useCallback((stage: ParcelStage) => {
    setParcel((cur) => {
      if (!cur || cur.kind === 'error' || cur.stage !== stage) return cur;
      if (stage === 'seal' && cur.kind === 'out') return { ...cur, stage: 'address' };
      if (stage === 'send') return { ...cur, boxDone: true };
      if (stage === 'unpack' && cur.kind === 'in' && cur.added == null) {
        // імпорт — поза оновленням стану
        window.setTimeout(() => void unpackRef.current(cur), 0);
        return cur;
      }
      if (stage === 'gone') return cur.kind === 'in' && cur.added != null ? { ...cur, boxDone: true } : null;
      return cur;
    });
  }, []);

  /** Клапани вперлись у стос — книжки перекладають у більшу коробку */
  const onParcelBigger = useCallback((size: number) => {
    setParcel((cur) => (cur && cur.kind === 'out' && cur.stage === 'seal' ? { ...cur, boxSize: size, bigger: true } : cur));
  }, []);

  // ── Марки на посилці ──
  const stampTexts = useMemo<StampTexts>(() => {
    const s = t.parcel.stamps;
    return {
      post: t.parcel.box.post,
      value: t.parcel.box.value,
      airmail: s.airmail,
      fragile: s.fragileText,
      up: s.upText,
      care: s.careText,
      kg: s.kgText,
      kotoposhta: s.kotoposhtaText,
    };
  }, [t]);
  const stampLabels = useMemo(
    () => ({
      airmail: stampTexts.airmail,
      fragile: stampTexts.fragile,
      up: stampTexts.up,
      care: stampTexts.care,
      kg: stampTexts.kg,
      kotoposhta: stampTexts.kotoposhta,
    }),
    [stampTexts]
  );
  const outStamps: PlacedStamp[] = parcel?.kind === 'out' ? parcel.stamps ?? [] : [];
  /** На коробці разом із тією, що в руці (взята з коробки — ще її) */
  const stampCount = outStamps.length + (heldStamp?.origin ? 1 : 0);
  // вага посилки з книжок у коробці; оплата — марками «Моря» й «Саду» (1 марка = 1 кг), узята в руку з коробки ще рахується
  const parcelItems = parcel?.kind === 'out' ? parcel.items : null;
  const parcelWeight = useMemo(
    () => (parcelItems && parcelItems.length ? parcelWeightKg(parcelItems.map((u) => books.find((b) => b.uuid === u) ?? {})) : 0),
    [parcelItems, books]
  );
  const weightStamps = weightPaid(outStamps) + (heldStamp?.origin && isPostage(heldStamp.id) ? 1 : 0);
  // куди посилка: марка з «Подорожей» на коробці (узята в руку з коробки — ще її)
  const destination = destinationOf(outStamps) ?? (heldStamp?.origin && isDestination(heldStamp.id) ? heldStamp.id : null);
  // хто доставляє: наліпка з «Доставки» (так само — узята з коробки ще її)
  const service = serviceOf(outStamps) ?? (heldStamp?.origin && isService(heldStamp.id) ? heldStamp.id : null);
  const setOutStamps = useCallback((fn: (list: PlacedStamp[]) => PlacedStamp[]) => {
    setParcel((cur) => (cur && cur.kind === 'out' ? { ...cur, stamps: fn(cur.stamps ?? []) } : cur));
  }, []);
  useEffect(() => {
    stampCursor.current.held = heldStamp ? { id: heldStamp.id, rot: heldStamp.rot } : null;
  }, [heldStamp]);
  useEffect(() => {
    stampCursor.current.removing = removingStamps;
  }, [removingStamps]);

  /** Відкласти марку з руки: узяту з коробки — назад на її місце */
  const putBackStamp = useCallback(() => {
    const origin = heldStamp?.origin;
    if (origin) {
      setOutStamps((list) => {
        const next = list.slice();
        next.splice(Math.min(origin.index, next.length), 0, origin.stamp);
        return next.slice(0, MAX_STAMPS);
      });
    }
    setHeldStamp(null);
  }, [heldStamp, setOutStamps]);

  const enterStampMode = useCallback(() => {
    setHeldStamp(null);
    setRemovingStamps(false);
    // спершу — куди (не вибрано — «Подорожі»), тоді — хто доставляє («Доставка»), тоді — оплата за вагою («Море»)
    if (!destination) setStampSheet('travel');
    else if (!service) setStampSheet('service');
    else if (weightStamps < parcelWeight) setStampSheet('sea');
    setStampMode(true);
  }, [destination, service, weightStamps, parcelWeight]);
  const exitStampMode = useCallback(() => {
    putBackStamp();
    setRemovingStamps(false);
    setStampMode(false);
    // з режиму марок коробка повертається передом до нас
    setBoxTurn(0);
  }, [putBackStamp]);
  // марки ліплять, поки закрита коробка чекає адреси; пішла далі (надіслали, відкрили) — режим сам закривається
  const stampable = parcel?.kind === 'out' && parcel.stage === 'address' && !parcel.busy;
  useEffect(() => {
    if (stampMode && !stampable) {
      setHeldStamp(null);
      setRemovingStamps(false);
      setStampMode(false);
    }
  }, [stampMode, stampable]);

  /** Альбом: узяти марку в руку (ще раз по тій самій — відкласти); коробка вся в марках — ні */
  const pickStamp = (id: string) => {
    setRemovingStamps(false);
    if (heldStamp && !heldStamp.origin && heldStamp.id === id) {
      setHeldStamp(null);
      return;
    }
    if (heldStamp?.origin) putBackStamp();
    if (stampCount >= MAX_STAMPS) return;
    // куди й хто доставляє — по одному: друга марка з «Подорожей» чи «Доставки» не береться, поки на коробці є перша
    // (узята з коробки щойно повернулась туди)
    const only = onePerBoxSheet(id);
    if ((only === 'travel' && destination) || (only === 'service' && service)) return;
    setHeldStamp({ id, rot: 0 });
  };

  /** Клік по кадру: наліпити марку з руки — чи взяти (зняти) наліплену; правий — відкласти чи зняти */
  const onStagePress = (x: number, y: number, button: number) => {
    const api = stampApi.current;
    if (!api) return;
    if (button === 2) {
      if (heldStamp) {
        putBackStamp();
        return;
      }
      const i = api.stampAt(x, y);
      if (i >= 0) setOutStamps((list) => list.filter((_, k) => k !== i));
      return;
    }
    if (heldStamp) {
      const hit = api.hit(x, y);
      if (!hit) return;
      const [w, h] = stampSizeOf(heldStamp.id);
      const at = clampOnFace(api.size(), hit.face, hit.u, hit.v, w, h, heldStamp.rot);
      const placed: PlacedStamp = { id: heldStamp.id, face: hit.face, u: at.u, v: at.v, rot: heldStamp.rot };
      setOutStamps((list) => [...list, placed].slice(0, MAX_STAMPS));
      // марка «Моря» чи «Саду» лишається в руці, поки вагу не оплачено: одна марка — 1 кг, тож клацай далі
      const moreWeight = isPostage(placed.id) && !heldStamp.origin && weightStamps + 1 < parcelWeight && stampCount + 1 < MAX_STAMPS;
      setHeldStamp(moreWeight ? { id: placed.id, rot: placed.rot } : null);
      return;
    }
    const i = api.stampAt(x, y);
    const s = outStamps[i];
    if (i < 0 || !s) return;
    setOutStamps((list) => list.filter((_, k) => k !== i));
    if (!removingStamps) setHeldStamp({ id: s.id, rot: s.rot, origin: { stamp: s, index: i } });
  };

  const turnStamp = (by: number) => setHeldStamp((h) => (h ? { ...h, rot: Math.atan2(Math.sin(h.rot + by), Math.cos(h.rot + by)) } : h));

  // Накладна з підсумком (посилку зібрано / книжки на полиці) сама зникає за кілька секунд
  const parcelDone = !!parcel && parcel.kind !== 'error' && !!parcel.boxDone;
  useEffect(() => {
    if (!parcelDone) return;
    const id = window.setTimeout(() => setParcel(null), 7000);
    return () => window.clearTimeout(id);
  }, [parcelDone]);

  const parcelTexts = useMemo(() => {
    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    return { ...t.parcel.box, date: `${pad(now.getDate())}.${pad(now.getMonth() + 1)}.${String(now.getFullYear()).slice(2)}` };
  }, [t]);

  /** Що бачить полиця: коробку (поки вона в кадрі) */
  const parcelView: ParcelView | null = useMemo(() => {
    if (!parcel || parcel.kind === 'error' || parcel.boxDone) return null;
    if (parcel.kind === 'out') {
      return {
        stage: parcel.stage,
        items: parcel.items,
        addressee: parcel.to,
        texts: parcelTexts,
        packing: parcel.stage === 'pack',
        boxSize: parcel.boxSize ?? 0,
        stamps: parcel.stamps ?? [DEFAULT_PLACEMENT],
        labels: stampLabels,
        stampMode,
        turn: boxTurn,
      };
    }
    // отримана посилка приїжджає в коробці під свої книжки: за їхньою товщиною (як на полиці)
    const thick = parcel.contents.library.books.reduce(
      (sum, b) => sum + spineWidth(b.spineRatio || (b.pageCount ? calculateSpineRatio(b.pageCount) : 0.18)),
      0
    );
    return {
      stage: parcel.stage,
      items: [],
      addressee: parcel.contents.library.parcel?.to ?? '',
      texts: parcelTexts,
      packing: false,
      boxSize: boxSizeFor(thick),
      // марки, які наліпив відправник; посилка зі старішої версії — із звичною
      stamps: parcel.contents.library.parcel?.stamps ? sanitizeStamps(parcel.contents.library.parcel.stamps, (id) => !!stampById(id)) : [DEFAULT_PLACEMENT],
      labels: stampLabels,
      turn: boxTurn,
    };
  }, [parcel, parcelTexts, stampLabels, stampMode, boxTurn]);

  // Q/E — обернути закриту коробку й поза режимом марок (адреса, отримана посилка); у режимі марок їх ловить шар
  // марок. Поки друкують ім'я — це літери, не обертання.
  const closedBoxShown = !!parcel && ((parcel.kind === 'out' && parcel.stage === 'address' && !parcel.busy) || (parcel.kind === 'in' && parcel.stage === 'arrive'));
  useEffect(() => {
    if (!closedBoxShown || stampMode || isReadingMode) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) return;
      if (e.code === 'KeyQ') setBoxTurn((n) => n - 1);
      else if (e.code === 'KeyE') setBoxTurn((n) => n + 1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [closedBoxShown, stampMode, isReadingMode]);
  // коробки нема — наступна почне передом до нас
  const boxShown = !!parcelView;
  useEffect(() => {
    if (!boxShown) setBoxTurn(0);
  }, [boxShown]);

  /** Що на накладній */
  const slipView: SlipView | null = useMemo(() => {
    if (!parcel) return null;
    if (parcel.kind === 'error') return { mode: 'error', message: parcel.message, receiving: parcel.receiving };
    const titleOf = (uuid: string): SlipBook => {
      const b = books.find((x) => x.uuid === uuid);
      return { uuid, title: b?.title || '…', author: b?.author || undefined };
    };
    if (parcel.kind === 'out') {
      if (parcel.stage === 'pack') return { mode: 'pack', books: parcel.items.map(titleOf) };
      if (parcel.stage === 'seal') return { mode: 'seal', bigger: !!parcel.bigger };
      if (parcel.stage === 'address')
        return {
          mode: 'address',
          to: parcel.to,
          withNotes: parcel.withNotes,
          busy: parcel.busy,
          weight: parcelWeight,
          paid: weightPaid(parcel.stamps ?? []),
          destination: destinationOf(parcel.stamps ?? []),
          service: serviceOf(parcel.stamps ?? []),
        };
      if (parcel.stage === 'send' && parcel.file) return { mode: 'sent', file: parcel.file };
      return null;
    }
    if (parcel.stage === 'arrive') {
      const have = new Set(books.map((b) => b.uuid));
      return {
        mode: 'receive',
        destination: destinationOf(sanitizeStamps(parcel.contents.library.parcel?.stamps, (id) => !!stampById(id))),
        service: serviceOf(sanitizeStamps(parcel.contents.library.parcel?.stamps, (id) => !!stampById(id))),
        to: parcel.contents.library.parcel?.to ?? '',
        withNotes: !!parcel.contents.library.parcel?.withNotes || !parcel.contents.library.parcel,
        books: parcel.contents.library.books.map((b) => ({ uuid: b.uuid, title: b.title, author: b.author, have: have.has(b.uuid) })),
      };
    }
    if (parcel.added != null) return { mode: 'unpacked', added: parcel.added };
    return parcel.stage === 'unpack' ? { mode: 'unpacking' } : null;
  }, [parcel, books, parcelWeight]);

  return (
    <div
      className="bookshelf-container"
      onDragOver={(e) => {
        if (Array.from(e.dataTransfer.items).some((i) => i.kind === 'file')) e.preventDefault();
      }}
      onDrop={(e) => {
        // посилка (.ovd) — коробкою, резервна копія (.ovbak) — у вікно відновлення
        const files = Array.from(e.dataTransfer.files);
        const parcelFile = files.find(isParcelFile);
        const copy = files.find(isBackupFile);
        if (!parcelFile && !copy) return;
        e.preventDefault();
        if (parcelFile) void receiveParcel(parcelFile);
        else {
          setOpenDockMenu(null);
          setBackupFile(copy!);
          setBackupOpen(true);
        }
      }}
    >
      <input
        ref={fileInputRef}
        type="file"
        accept={SUPPORTED_ACCEPT}
        onChange={handleFileSelect}
        style={{ display: 'none' }}
      />
      <input
        ref={parcelFileRef}
        type="file"
        accept={`.${PARCEL_EXT}`}
        style={{ display: 'none' }}
        data-testid="parcel-file"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) void receiveParcel(file);
        }}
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
              isModalOpen={!!editingBook || aboutOpen || shortcutsOpen || whatsNewOpen || updatePromptOpen || controlsOpen || backupOpen}
              parcel={parcelView}
              onParcel={toggleParcelBook}
              onParcelStageDone={onParcelStageDone}
              onParcelBigger={onParcelBigger}
              parcelStampCursor={stampCursor}
              parcelStampApi={stampApi}
              arrivals={arrivals}
              parcelInsetRef={parcelSlipRef}
              dockRef={dockRef}
              onRead={onSelectBook || (() => {})}
              onDelete={handleDeleteBook}
              onEdit={handleOpenEdit}
              onMoveBook={handleMoveBook}
              onUploadToSlot={handleUploadToSlot}
              onReadingStateChange={handleReadingStateChange}
              onProgressChange={handleProgressChange}
              onOpenControls={openControls}
            />
            )}
          </Suspense>

          {/* Плаваючий док — видимий на полиці, ховається суто під час читання або модалки */}
          {!isReadingMode && !editingBook && !aboutOpen && !shortcutsOpen && !whatsNewOpen && !updatePromptOpen && !controlsOpen && !backupOpen && !(stampMode && stampable) && (
            <div ref={dockRef} className="shelf-actions shelf-actions--floating">
              <button
                type="button"
                // підпис ховається у дуже вузькому вікні (лишається «+») — назва кнопки та сама
                aria-label={t?.shelf?.addBook || 'Додати книгу'}
                title={t?.shelf?.addBook || 'Додати книгу'}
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
                  whiteSpace: 'nowrap',
                }}
              >
                <span aria-hidden="true">+</span>
                <span className="shelf-dock-label">{t?.shelf?.addBook || 'Додати книгу'}</span>
              </button>

              {/* Поділитись книжками: коробка-посилка */}
              <button
                type="button"
                className={parcel?.kind === 'out' && !parcel.boxDone ? 'shelf-share-btn active' : 'shelf-share-btn'}
                title={t.parcel.dockTitle}
                aria-label={t.parcel.dockButton}
                aria-pressed={parcel?.kind === 'out' && !parcel.boxDone}
                onClick={startParcel}
              >
                <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" aria-hidden="true">
                  <path d="M3.5 8.2 12 4l8.5 4.2v8.6L12 21l-8.5-4.2z" />
                  <path d="M3.5 8.2 12 12.4l8.5-4.2M12 12.4V21" />
                  <path d="m7.7 6.1 8.6 4.3" />
                </svg>
                <span className="shelf-dock-label">{t.parcel.dockButton}</span>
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
                        setControlsOpen(true);
                        setOpenDockMenu(null);
                      }}
                    >
                      <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true" style={{ flexShrink: 0 }}>
                        <path d="M3 17v2h6v-2H3zM3 5v2h10V5H3zm10 16v-2h8v-2h-8v-2h-2v6h2zM7 9v2H3v2h4v2h2V9H7zm14 4v-2H11v2h10zm-6-4h2V7h4V5h-4V3h-2v6z" />
                      </svg>
                      <span>{t?.controls?.menuItem || 'Налаштування'}</span>
                    </button>
                    <button
                      type="button"
                      className="shelf-help-item shelf-help-item-btn"
                      onClick={() => {
                        setOpenDockMenu(null);
                        setBackupFile(null);
                        setBackupOpen(true);
                      }}
                    >
                      <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true" style={{ flexShrink: 0 }}>
                        <path d="M17 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V7l-4-4zm-5 16a3 3 0 1 1 0-6 3 3 0 0 1 0 6zm3-10H5V5h10v4z" />
                      </svg>
                      <span>{t.backup.menuItem}</span>
                    </button>
                    <button
                      type="button"
                      className="shelf-help-item shelf-help-item-btn"
                      onClick={() => {
                        setOpenDockMenu(null);
                        parcelFileRef.current?.click();
                      }}
                    >
                      <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true" style={{ flexShrink: 0 }}>
                        <path d="M20.54 5.23 19.15 3.55A1.45 1.45 0 0 0 18 3H6c-.47 0-.88.21-1.16.55L3.46 5.23C3.17 5.57 3 6.02 3 6.5V19a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6.5c0-.48-.17-.93-.46-1.27zM12 17.5 6.5 12H10v-2h4v2h3.5L12 17.5zM5.12 5l.81-1h12l.94 1H5.12z" />
                      </svg>
                      <span>{t.parcel.receiveMenuItem}</span>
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
                {parcel?.kind === 'out' && parcel.stage === 'pack'
                  ? t.parcel.dockHint
                  : t?.shelf?.dockHint || 'Затисніть для перетягування книги • Скрол для наближення'}
              </span>
            </div>
          )}
        </div>
      </div>

      {/* Модальне вікно редагування в стилі бланка Ovid */}
      {editingBook && (
        <div className="upload-modal-overlay" {...editBackdrop}>
          <div className="uf-doc uf-edit" onClick={(e) => e.stopPropagation()}>
            <div className="uf-form-no">
              {t?.editModal?.formNo || 'КАРТКА КНИГИ'} <small>· {t?.editModal?.formKind || 'РЕДАГУВАННЯ'}</small>
            </div>

            {/* Назва книги */}
            <div className="uf-field">
              <div className="uf-print">{t?.editModal?.titleField || 'НАЗВА'}</div>
              <input type="text" className="uf-input uf-input--title" value={editTitle} onChange={(e) => setEditTitle(e.target.value)} />
            </div>

            {/* Автор книги */}
            <div className="uf-field">
              <div className="uf-print">{t?.editModal?.authorField || 'АВТОР'}</div>
              <input type="text" className="uf-input" value={editAuthor} onChange={(e) => setEditAuthor(e.target.value)} />
            </div>

            {/* Повзунок товщини */}
            <div className="uf-field">
              <div className="uf-field-head">
                <span className="uf-print">{t?.editModal?.thicknessField || 'ТОВЩИНА'}</span>
                <span className="uf-field-note">
                  {editRatio > 0.25 ? (t?.editModal?.thicknessThick || 'Товстий том') : editRatio > 0.15 ? (t?.editModal?.thicknessNormal || 'Стандартна') : (t?.editModal?.thicknessThin || 'Тонка')}
                </span>
              </div>
              <input
                type="range"
                className="uf-range"
                min="0.09"
                max="0.32"
                step="0.01"
                value={editRatio}
                onChange={(e) => setEditRatio(parseFloat(e.target.value))}
              />
            </div>

            {/* Колір корінця */}
            <div className="uf-field">
              <div className="uf-print">{t?.editModal?.colorField || 'КОЛІР ПАЛІТУРКИ'}</div>
              <div className="uf-swatches">
                {PRESET_SPINE_COLORS.map((col) => (
                  <div
                    key={col.hex}
                    onClick={() => setEditColor(col.hex)}
                    className={editColor === col.hex ? 'uf-swatch uf-swatch--round active' : 'uf-swatch uf-swatch--round'}
                    style={{ background: col.hex }}
                    title={col.name}
                  />
                ))}
                <input
                  type="color"
                  className="uf-swatch-custom"
                  value={editColor}
                  onChange={(e) => setEditColor(e.target.value)}
                  title={t?.editModal?.customColor || 'Свій колір'}
                />
              </div>
            </div>

            {/* Кольоровий зріз */}
            <div className="uf-field">
              <div className="uf-field-head">
                <span className="uf-print">{t?.editModal?.sprayedEdgesField || 'КОЛЬОРОВИЙ ЗРІЗ'}</span>
                <div className="uf-field-links">
                  <button type="button" className="uf-link" onClick={() => setEditEdgeColor(editColor)}>
                    {t?.editModal?.matchSpine || 'У тон корінця'}
                  </button>
                  <span className="uf-field-dot">•</span>
                  <button type="button" className="uf-link uf-link--red" onClick={() => setEditEdgeColor(undefined)}>
                    {t?.editModal?.resetEdges || 'Оригінальний папір'}
                  </button>
                </div>
              </div>
              <div className="uf-swatches">
                {PRESET_EDGE_COLORS.map((col) => (
                  <div
                    key={col.hex}
                    onClick={() => setEditEdgeColor(col.hex)}
                    className={editEdgeColor === col.hex ? 'uf-swatch active' : 'uf-swatch'}
                    style={{ background: col.hex }}
                  />
                ))}
                <input
                  type="color"
                  className="uf-swatch-custom"
                  value={editEdgeColor || editColor}
                  onChange={(e) => setEditEdgeColor(e.target.value)}
                  title={t?.editModal?.customEdgeColor || 'Свій колір зрізу'}
                />
              </div>
            </div>

            {/* Кінчики закладок на боковому зрізі книжки — лише якщо закладки є */}
            {(editingBook.bookmarks?.length ?? 0) > 0 && (
              <div className="uf-toggle-row">
                <span className="uf-print">{t?.editModal?.bookmarkTabsField || 'ЗАКЛАДКИ НА ЗРІЗІ'}</span>
                <div className="uf-toggle" role="radiogroup" aria-label={t?.editModal?.bookmarkTabsField || 'ЗАКЛАДКИ НА ЗРІЗІ'}>
                  <button
                    type="button"
                    role="radio"
                    aria-checked={!editHideTabs}
                    className={editHideTabs ? 'uf-toggle-btn' : 'uf-toggle-btn active'}
                    onClick={() => setEditHideTabs(false)}
                  >
                    {t?.editModal?.bookmarkTabsShow || 'Видно'}
                  </button>
                  <button
                    type="button"
                    role="radio"
                    aria-checked={editHideTabs}
                    className={editHideTabs ? 'uf-toggle-btn active' : 'uf-toggle-btn'}
                    onClick={() => setEditHideTabs(true)}
                  >
                    {t?.editModal?.bookmarkTabsHide || 'Сховати'}
                  </button>
                </div>
              </div>
            )}

            {/* Обкладинка */}
            <div className="uf-field">
              <div className="uf-print">{t?.editModal?.coverField || 'ОБКЛАДИНКА'}</div>
              <div className="uf-cover-row">
                {editCover && <img className="uf-cover-preview" src={editCover} alt="Cover preview" />}
                <button type="button" className="uf-cover-btn" onClick={() => coverInputRef.current?.click()}>
                  {editCover ? (t?.editModal?.changeCover || 'Замінити зображення...') : (t?.editModal?.addCover || '+ Додати зображення')}
                </button>
                <input ref={coverInputRef} type="file" accept="image/*" onChange={handleCustomCoverUpload} style={{ display: 'none' }} />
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

      <AboutDialog open={aboutOpen} onClose={() => setAboutOpen(false)} onShowWhatsNew={openWhatsNewFromAbout} />
      <BackupDialog
        open={backupOpen}
        initial={backupFile}
        onClose={closeBackup}
        onRestore={restoreBackup}
      />
      {/* Після відновлення перечитуємо все разом (полиці, шафу, тему, шпалери) — найпростіше перезапуском сторінки */}
      {stampMode && stampable && !isReadingMode && (
        <>
          <StampStage
            cursor={stampCursor}
            held={heldStamp?.id ?? null}
            texts={stampTexts}
            onPress={onStagePress}
            onTurn={turnStamp}
            onTurnBox={(by) => setBoxTurn((n) => n + by)}
            onEscape={() => (heldStamp ? putBackStamp() : exitStampMode())}
            onToggleRemoving={() => {
              if (heldStamp) putBackStamp();
              setRemovingStamps((on) => !on);
            }}
          />
          <StampAlbum
            rootRef={parcelSlipRef}
            sheet={stampSheet}
            onSheet={setStampSheet}
            held={heldStamp && !heldStamp.origin ? heldStamp.id : null}
            onPick={pickStamp}
            count={stampCount}
            max={MAX_STAMPS}
            removing={removingStamps}
            onRemoving={(on) => {
              if (heldStamp) putBackStamp();
              setRemovingStamps(on);
            }}
            onDone={exitStampMode}
            texts={stampTexts}
            weight={{ need: parcelWeight, paid: weightStamps }}
            destination={destination}
            service={service}
          />
          <StampKeys />
        </>
      )}
      {slipView && !isReadingMode && !(stampMode && stampable) && (
        <ParcelSlip
          view={slipView}
          rootRef={parcelSlipRef}
          onStamps={enterStampMode}
          onTake={toggleParcelBook}
          onFinish={() =>
            setParcel((cur) =>
              cur && cur.kind === 'out' && cur.stage === 'pack' && cur.items.length > 0
                ? { ...cur, stage: 'seal', bigger: false, stamps: cur.stamps ?? [DEFAULT_PLACEMENT] }
                : cur
            )
          }
          onCancel={() => setParcel((cur) => (cur && cur.kind !== 'error' ? { ...cur, stage: 'gone' } : null))}
          onTo={(to) => setParcel((cur) => (cur && cur.kind === 'out' ? { ...cur, to } : cur))}
          onWithNotes={(withNotes) => setParcel((cur) => (cur && cur.kind === 'out' ? { ...cur, withNotes } : cur))}
          onSend={sendParcel}
          onReopen={() => setParcel((cur) => (cur && cur.kind === 'out' && !cur.busy ? { ...cur, stage: 'pack' } : cur))}
          onUnpack={() => setParcel((cur) => (cur && cur.kind === 'in' && cur.stage === 'arrive' ? { ...cur, stage: 'unpack' } : cur))}
          onClose={() => setParcel(null)}
        />
      )}
      {updatePromptOpen && (
        <UpdatePrompt
          state={updateState}
          onUpdate={downloadUpdate}
          onInstall={installUpdate}
          onCheck={checkUpdate}
          onLater={closeUpdatePrompt}
        />
      )}
      <ShortcutsDialog open={shortcutsOpen} onClose={closeShortcuts} />
      <ControlsDialog open={controlsOpen} onClose={closeControls} />
      <WhatsNewDialog open={whatsNewOpen} onClose={closeWhatsNew} />
    </div>
  );
};

export default BookShelf;