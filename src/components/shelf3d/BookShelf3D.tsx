import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { Canvas, useFrame, useThree, ThreeEvent } from '@react-three/fiber';
import { db, BookRecord, loadBookWithData } from '../../db';
import { useI18n } from '../../i18n';
import {
  Book,
  ShelfMoveTarget,
  ShelfUploadTarget,
  UserBookProgress,
  TranslationProgress,
} from './types';
import {
  BOOK_DEPTH,
  BOOK_GAP,
  BOOK_HEIGHT,
  DEFAULT_SPINE_RATIO,
  clampSpineRatio,
  pickMostRecentRead,
} from './layout';
import {
  FLOOR_Y,
  layoutCloset,
  resolveClosetDrop,
  type BookMove,
  type ClosetDropTarget,
  type ClosetLayout,
  type ClosetPlaque,
  type ClosetState,
  type ClosetUploadTarget,
} from './closet';
import { Bookcase, ShelfPlaque, getStudioEnvMap, type HoldStart, type HoverKind } from './Closet3D';
import { Room3D } from './Room3D';
import { HoldRing, HoverHint } from './HoldRing';
import { useClosetEditing } from './useClosetEditing';
import {
  averageColor,
  makeCoverCanvas,
  makePageEdgesCanvas,
  makeProcessingCoverCanvas,
  makeProcessingSpineCanvas,
  makeSpineCanvas,
  makeSprayedEdgesCanvas,
  makeUploadGhostCanvas,
  SpineEnd,
} from './fallbackTextures';
import { seededRandom } from './woodTexture';
import { getShelfTheme, loadShelfThemePref } from './shelfThemes';
import { ReadingDesk3D } from './ReadingDesk3D';
import { BookSearchPanel, READING_DOCK_AUTOHIDE_MS, ReadingDock } from './ReadingTools';
import { useAutoHide } from './useAutoHide';
import { buildSearchIndex, rangeHighlights, type PageHighlight } from './bookSearch';
import {
  DEFAULT_TOOL_COLORS,
  PEN_WIDTH,
  annotationMarks,
  inkByPage,
  inkNear,
  makeInkAnnotation,
  makeTextAnnotation,
  isPlaced,
  mergeMarks,
  offsetAt,
  relocateAnnotations,
  selectionBetween,
  simplifyStroke,
  textAnnotationsAt,
  type Annotation,
  type AnnotationTool,
  type ColorTool,
  type TextAnnotation,
  type TextPos,
} from './annotations';
import { deleteAnnotations, loadAnnotations, putAnnotations } from './annotationStore';
import { NoteCard, NotesPanel } from './NotesTools';
import { PANEL_EXIT_MS, usePresence } from './usePresence';
import { groupByChapter, notesMarkdown } from './notesList';
import { bookmarkOnSpread, relocateBookmarks, toggleBookmark, type Bookmark } from './bookmarks';
import { useReadingTimeLeft } from './useReadingTime';
import { makeRibbonGeometry } from './ribbonGeometry';
import { TIP_OUT, makeTabTipsGeometry, type TabTip } from './tabTipGeometry';
import { parseFullEpub, LAYOUT_VERSION, PAGE_FRAME } from './useBookPages';
import { CONTACT_SHADOW_OPACITY, getContactShadowTexture } from './contactShadow';
import { ParcelBox3D, type ParcelBoxTexts, type StampApi, type StampCursor } from './ParcelBox3D';
import type { PlacedStamp } from './stampPlacement';
import type { StampLabels } from './parcelStamps';
import { screenRect } from '../../uiScale';
import type { ParcelStage } from './parcelMotion';
import { isPdfBuffer } from '../../utils/fileFormat';
import { getControls, isAction, type ActionId } from '../../controls/controls';
import './BookShelf3D.css';

export interface BookShelf3DProps {
  books: Book[];
  /** Шафа з широкими полицями (межі, полиці, перегородки, підписи секцій). */
  closet: ClosetState;
  /** Нова форма шафи разом із переміщеннями книжок між секціями. */
  onClosetChange?: (closet: ClosetState, moves: BookMove[]) => void;
  /** Шпалери на стіні за шафою (wallpapers.ts). */
  wallpaper: string;
  shelfTheme?: string;
  loading: boolean;
  showProgress: boolean;
  progressMap: Map<string, UserBookProgress>;
  translationProgress: Map<string, TranslationProgress>;
  currentUserId?: number | null;
  isModalOpen?: boolean;
  onRead: (bookUuid: string) => void;
  onDelete: (bookUuid: string) => void;
  onEdit?: (bookUuid: string) => void;
  onUploadToSlot?: (target: ShelfUploadTarget) => void;
  onMoveBook?: (
    bookUuid: string,
    target: ShelfMoveTarget,
    insertIndex: number
  ) => void;
  onReadingStateChange?: (isReading: boolean) => void;
  onProgressChange?: (bookUuid: string, progress: number) => void;
  /** Відкрити налаштування керування (пункт «⋮» під час читання) */
  onOpenControls?: () => void;
  /** Посилка з книжками (поділитись / отримати): коробка в кадрі */
  parcel?: ParcelView | null;
  /** Покласти книжку в посилку чи вийняти (клік коліщатком по книжці, «+ У посилку» в картці) */
  onParcel?: (bookUuid: string) => void;
  /** Анімацію етапу посилки закінчено */
  onParcelStageDone?: (stage: ParcelStage) => void;
  /** Стос не влазить у коробку — береться більша (розмір у BOX_SIZES) */
  onParcelBigger?: (size: number) => void;
  /** Режим марок: курсор (полиця ловить мишу над кадром) і що коробка вміє сказати про влучання */
  parcelStampCursor?: React.MutableRefObject<StampCursor>;
  parcelStampApi?: React.MutableRefObject<StampApi | null>;
  /** Книжки, що зараз вилітають із розпакованої посилки на полицю */
  arrivals?: ReadonlySet<string>;
  /** Накладна посилки: поки вона відкрита, шафу відсунуто праворуч від її колонки (там і коробка) */
  parcelInsetRef?: React.RefObject<HTMLElement | null>;
  /** Док полиці: коробка посилки не заходить під нього */
  dockRef?: React.RefObject<HTMLElement | null>;
}

/** Посилка для полиці: етап, що в коробці, кому — і написи на коробці */
export interface ParcelView {
  stage: ParcelStage;
  items: string[];
  addressee: string;
  texts: ParcelBoxTexts;
  /** Можна класти книжки (етап пакування) — тоді в картці книжки є «+ У посилку» */
  packing: boolean;
  /** Розмір коробки (BOX_SIZES), з якого вона починає: більша, якщо вже перекладали, чи за товщиною отриманих книжок */
  boxSize?: number;
  /** Наліплені марки */
  stamps?: readonly PlacedStamp[];
  /** Написи наліпок (мова програми) */
  labels?: StampLabels;
  /** Режим марок: коробка велика посередині, марки ліпить людина */
  stampMode?: boolean;
  /** Обертання закритої коробки (Q/E), у чвертях оберту */
  turn?: number;
}

const DRAG_START_PX_MOUSE = 6;
const DRAG_START_PX_TOUCH = 10;
const CLOTH_FALLBACK = '#3a3026';
const RIBBON_RED = '#a63d2b';

/** Дії керування, що вмикають інструменти нотаток (клавіші — в налаштуваннях керування, src/controls) */
const TOOL_OF_ACTION: [ActionId, AnnotationTool][] = [
  ['toolHighlight', 'highlight'],
  ['toolUnderline', 'underline'],
  ['toolStrike', 'strike'],
  ['toolNote', 'note'],
  ['toolPen', 'pen'],
  ['toolEraser', 'eraser'],
];
const MIN_ZOOM = 2.5;
const FOCUSED_MIN_ZOOM = 4.4;
/**
 * Поки посилка в кадрі, шафу не наближаємо ближче, ніж кадр, з яким посилка відкривається (і не ближче, ніж до вибраної
 * книжки): шафа не підступає впритул до коробки, книжки не стають велетенськими поруч із нею, а копія, що летить у
 * коробку, не стартує на пів екрана. Відходити далі — можна.
 */
const PARCEL_MIN_ZOOM = FOCUSED_MIN_ZOOM;

/** Найближче, куди можна наблизитись: вибрана книжка чи посилка в кадрі (fitZ — перший кадр під книжки) — не впритул */
function nearestZoom(focused: boolean, parcelOpen: boolean, fitZ: number): number {
  if (focused) return FOCUSED_MIN_ZOOM;
  return parcelOpen ? Math.max(PARCEL_MIN_ZOOM, fitZ) : MIN_ZOOM;
}
const OPEN_FOCUS_BIAS = 0.6;
/** Скільки стіни видно довкола шафи, коли її віддалити повністю. */
const ROOM_MARGIN_X = 1.6;
const ROOM_MARGIN_TOP = 1.0;
/** Скільки підлоги видно під шафою. */
const FLOOR_REVEAL = 0.9;
const MAX_ROOM_ZOOM = 46;

function makeNeutralCanvas(w = 16, h = 16): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#4a3f34';
    ctx.fillRect(0, 0, w, h);
  }
  return c;
}

function useArtTexture(
  url: string | null,
  makeFallback: () => HTMLCanvasElement,
  fallbackKey: string,
  onLoaded?: (tex: THREE.Texture) => void
): THREE.Texture {
  const onLoadedRef = useRef(onLoaded);
  onLoadedRef.current = onLoaded;

  const fallback = useMemo(() => {
    const tex = new THREE.CanvasTexture(makeFallback());
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }, [fallbackKey]);
  useEffect(() => () => fallback.dispose(), [fallback]);

  const neutral = useMemo(() => {
    if (!url) return null;
    const tex = new THREE.CanvasTexture(makeNeutralCanvas());
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }, [url]);
  useEffect(() => () => neutral?.dispose(), [neutral]);

  const [loaded, setLoaded] = useState<THREE.Texture | null>(null);
  useEffect(() => () => loaded?.dispose(), [loaded]);

  useEffect(() => {
    setLoaded(null);
    if (!url) return;
    let cancelled = false;
    const loader = new THREE.TextureLoader();
    loader.setCrossOrigin('anonymous');
    const apply = (tex: THREE.Texture) => {
      if (cancelled) {
        tex.dispose();
        return;
      }
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = 8;
      setLoaded(tex);
      onLoadedRef.current?.(tex);
    };
    loader.load(url, apply, undefined, () => {
      if (cancelled) return;
      const bust = url + (url.includes('?') ? '&' : '?') + 'cors=1';
      loader.load(bust, apply, undefined, () => {
        if (cancelled) return;
        setLoaded(fallback);
        onLoadedRef.current?.(fallback);
      });
    });
    return () => {
      cancelled = true;
    };
  }, [fallback, url]);

  if (!url) return fallback;
  return loaded ?? neutral ?? fallback;
}

/** Кінчики закладок висуваються, коли книжку повернуто обкладинкою хоча б на цю частку */
const TIPS_TURNED = 0.75;
/** Швидкість висування й ховання кінчиків (1/с): ~90 % шляху за 0.25 с і 0.2 с */
const TIPS_OUT_RATE = 9;
const TIPS_IN_RATE = 12;
/** Схований кінчик — на стільки глибше в сторінках (до корінця), що й зовні його не видно */
const TIPS_HIDE = TIP_OUT + 0.002;
const TIPS_HIDDEN_POS: [number, number, number] = [0, 0, TIPS_HIDE];

function BookMesh({
  book,
  position,
  width,
  selected,
  anySelected,
  isModalOpen,
  onSelect,
  onSpineRatio,
  onArtReady,
  processingProgress,
  isRecent,
  themeId,
  dragDist,
  draggable,
  layout,
  draggingUuid,
  dragPointerId,
  dragWorldPos,
  dragShift,
  onDragEnd,
  row,
  onHoldStart,
  isClickBlocked,
  onParcel,
  onRegister,
  arrivalFrom,
}: any) {
  const { camera, gl } = useThree();
  const group = useRef<THREE.Group>(null);
  const mesh = useRef<THREE.Mesh>(null);
  const contact = useRef<THREE.Mesh>(null);
  const [hovered, setHovered] = useState(false);
  /** Вилітає з посилки: летить повільніше й дугою, доки не стане на місце */
  const arriving = useRef(false);

  const jitter = useMemo(() => {
    const rand = seededRandom(book.uuid);
    return {
      heightScale: 0.955 + rand() * 0.075,
      pushIn: -0.055 + rand() * 0.065,
      lean: (rand() - 0.5) * 0.014,
    };
  }, [book.uuid]);
  const bookHeight = BOOK_HEIGHT * jitter.heightScale;
  const shelfY = position[1] - (BOOK_HEIGHT - bookHeight) / 2;
  const [noticed, setNoticed] = useState(false);
  useEffect(() => {
    if (isRecent && (hovered || selected)) setNoticed(true);
  }, [isRecent, hovered, selected]);
  const emphasized = isRecent && !noticed;
  const restZ = position[2] + jitter.pushIn + (emphasized ? 0.3 : 0);
  const restY = shelfY + (emphasized ? 0.07 : 0);

  const [cloth, setCloth] = useState(CLOTH_FALLBACK);
  const processing = book.status === 'processing';

  const dragPlane = useMemo(() => new THREE.Plane(new THREE.Vector3(0, 0, 1), 0), []);
  const raycaster = useMemo(() => new THREE.Raycaster(), []);
  const ndcScratch = useMemo(() => new THREE.Vector2(), []);
  const hitScratch = useMemo(() => new THREE.Vector3(), []);
  const dragStart = useRef<{ x: number; y: number; pointerId: number; moved: boolean } | null>(null);
  const lastCandidate = useRef<ClosetDropTarget | null>(null);
  const lastShiftKey = useRef<string | null>(null);
  const justDragged = useRef(false);

  const handlePointerDown = useCallback((e: ThreeEvent<PointerEvent>) => {
    // клік коліщатком — книжка (копія) летить у посилку; без автопрокрутки Chromium
    if (e.button === 1) {
      if (isModalOpen || processing || !onParcel) return;
      e.stopPropagation();
      e.nativeEvent.preventDefault();
      onParcel(book.uuid);
      return;
    }
    if (isModalOpen || !draggable || processing) return;
    if (dragPointerId.current !== null) return;
    e.stopPropagation();
    (e.target as Element).setPointerCapture?.(e.pointerId);
    dragStart.current = { x: e.clientX, y: e.clientY, pointerId: e.pointerId, moved: false };
    dragPointerId.current = e.pointerId;
    // Затиснути книжку, не рухаючи мишу, — перегородка поруч із нею (рух скасовує й перетворюється на перетягування)
    onHoldStart?.(e, 'add-divider', { row, x: e.point.x });
  }, [draggable, processing, dragPointerId, isModalOpen, onHoldStart, row, onParcel, book.uuid]);

  const handlePointerMove = useCallback((e: ThreeEvent<PointerEvent>) => {
    if (isModalOpen) return;
    const start = dragStart.current;
    if (!start || start.pointerId !== e.pointerId) return;
    const dist = Math.hypot(e.clientX - start.x, e.clientY - start.y);
    const threshold = e.pointerType === 'touch' ? DRAG_START_PX_TOUCH : DRAG_START_PX_MOUSE;
    if (!start.moved && dist > threshold) {
      start.moved = true;
      draggingUuid.current = book.uuid;
    }
    if (!start.moved) return;
    e.stopPropagation();

    const rect = gl.domElement.getBoundingClientRect();
    ndcScratch.set(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
    raycaster.setFromCamera(ndcScratch, camera);
    if (!raycaster.ray.intersectPlane(dragPlane, hitScratch)) return;
    dragWorldPos.current.set(hitScratch.x, hitScratch.y, BOOK_DEPTH / 2 + 0.4);

    const candidate = resolveClosetDrop(hitScratch.x, hitScratch.y, layout, book.uuid);
    lastCandidate.current = candidate;

    const shiftKey = candidate ? `${candidate.row}:${candidate.sectionId}:${candidate.insertIndex}` : null;
    if (shiftKey !== lastShiftKey.current) {
      lastShiftKey.current = shiftKey;
      if (candidate) {
        const siblings = candidate.bookUuids.filter((uuid) => uuid !== book.uuid);
        const toShift = siblings.slice(candidate.insertIndex);
        dragShift.current = toShift.length > 0 ? { uuids: new Set(toShift), amount: width + BOOK_GAP } : null;
      } else {
        dragShift.current = null;
      }
    }
  }, [gl, camera, raycaster, dragPlane, ndcScratch, hitScratch, draggingUuid, dragWorldPos, dragShift, layout, book.uuid, width, isModalOpen]);

  const finishDrag = useCallback((e: ThreeEvent<PointerEvent>) => {
    const start = dragStart.current;
    if (!start || start.pointerId !== e.pointerId) return;
    dragStart.current = null;
    (e.target as Element).releasePointerCapture?.(e.pointerId);
    if (dragPointerId.current === e.pointerId) dragPointerId.current = null;

    if (start.moved) {
      justDragged.current = true;
      draggingUuid.current = null;
      dragShift.current = null;
      lastShiftKey.current = null;
      onDragEnd(book.uuid, lastCandidate.current);
      lastCandidate.current = null;
    }
  }, [dragPointerId, draggingUuid, dragShift, onDragEnd, book.uuid]);

  const displayTitle = book.original_title || book.title;
  const spineTex = useArtTexture(book.book_spine_img_url, () => makeSpineCanvas(displayTitle), `spine:${displayTitle}`, (tex) => {
    const img = tex.image as HTMLImageElement;
    if (img?.width && img?.height) {
      if (!book.spineRatio) onSpineRatio(book.uuid, clampSpineRatio(img.width / img.height));
      setCloth(averageColor(img, CLOTH_FALLBACK));
    }
  });
  const coverTex = useArtTexture(book.book_cover_img_url, () => makeCoverCanvas(displayTitle, book.author), `cover:${displayTitle}:${book.author}`);

  const bookDepth = useMemo(() => {
    const img = coverTex?.image as HTMLImageElement | HTMLCanvasElement | undefined;
    if (img && img.width && img.height) {
      const ratio = img.width / img.height;
      return bookHeight * Math.max(0.55, Math.min(0.78, ratio));
    }
    return BOOK_DEPTH;
  }, [coverTex, bookHeight]);

  const customEdgeColor = book.edgeColor;
  // Зріз сторінок: аркуші лежать стосом уздовж товщини книжки, тож лінії сторінок на бічній грані вертикальні
  // (див. drawPaperEdges і drawSprayedEdges). Верх і низ блоку — окремі текстури: біля корінця на них загортається тканина
  // (RoundedBoxGeometry дзеркалить v між верхньою й нижньою гранню: корінець у верхньої внизу полотна, у нижньої вгорі);
  // бічна грань тканини зверху й знизу не має.
  const pagesTex = useMemo(() => {
    const make = (spineEnd: SpineEnd) => {
      const t = new THREE.CanvasTexture(
        customEdgeColor ? makeSprayedEdgesCanvas(customEdgeColor, cloth, spineEnd) : makePageEdgesCanvas(cloth, spineEnd)
      );
      t.colorSpace = THREE.SRGBColorSpace;
      return t;
    };
    return { top: make('bottom'), bottom: make('top'), fore: make(null) };
  }, [customEdgeColor, cloth]);
  useEffect(
    () => () => {
      pagesTex.top.dispose();
      pagesTex.bottom.dispose();
      pagesTex.fore.dispose();
    },
    [pagesTex]
  );

  const baseColors = useMemo(() => {
    const white = new THREE.Color('#ffffff');
    const clothC = new THREE.Color(cloth);
    return [white, clothC, white, white, white, white];
  }, [cloth]);
  const dim = useRef(1);

  const glRef = useThree((s) => s.gl);
  const bookEnvMap = useMemo(() => getStudioEnvMap(glRef), [glRef]);

  // Атласна стрічка-ляссе: легкий блиск від студійного оточення, видно з обох боків (вона тонка й перегинається)
  const ribbonMat = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        color: RIBBON_RED,
        roughness: 0.42,
        metalness: 0.02,
        envMap: bookEnvMap,
        envMapIntensity: 0.3,
        side: THREE.DoubleSide,
      }),
    [bookEnvMap]
  );
  useEffect(() => () => ribbonMat.dispose(), [ribbonMat]);
  const ribbonBase = useMemo(() => new THREE.Color(RIBBON_RED), []);
  // Кінчики закладок на боковому зрізі: колір — у вершинах, матеріал лише затемнює разом із книжкою
  const tipMat = useMemo(() => new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.72 }), []);
  useEffect(() => () => tipMat.dispose(), [tipMat]);
  const tipsRef = useRef<THREE.Mesh>(null);
  /** Наскільки кінчики визирають (0 — сховані між сторінками, 1 — на місці) */
  const tipsOut = useRef(0);
  const initBook = useRef(getShelfTheme(loadShelfThemePref()).book);
  const bookTint = useRef(new THREE.Color(initBook.current.tint));
  const bookLift = useRef(initBook.current.lift);
  const bookSheen = useRef(initBook.current.sheen);
  const bookTargets = useMemo(() => {
    const b = getShelfTheme(themeId).book;
    return { b, tint: new THREE.Color(b.tint) };
  }, [themeId]);

  useEffect(() => {
    if (isModalOpen) {
      document.body.style.cursor = '';
      return;
    }
    document.body.style.cursor = hovered ? 'pointer' : '';
    return () => {
      document.body.style.cursor = '';
    };
  }, [hovered, isModalOpen]);

  useEffect(() => {
    // книжка з посилки вилітає з коробки й сама долітає на своє місце (кадр нижче веде її до цілі)
    const from = arrivalFrom?.current as THREE.Vector3 | null | undefined;
    if (from) {
      group.current?.position.copy(from);
      group.current?.scale.setScalar(0.55);
      arriving.current = true;
    } else group.current?.position.set(position[0], restY, restZ);
  }, []);

  // посилці потрібна сітка книжки (її копія летить у коробку)
  useEffect(() => {
    onRegister?.(book.uuid, mesh.current);
    return () => onRegister?.(book.uuid, null);
  }, [onRegister, book.uuid]);

  useFrame((state, delta) => {
    const g = group.current;
    if (!g) return;
    const isDragging = draggingUuid.current === book.uuid;
    const k = 1 - Math.exp(-delta * (isDragging ? 20 : arriving.current ? 3.2 : 7));

    let tx = position[0];
    let ty = restY;
    let tz = restZ;
    let ry = 0;
    let rz = jitter.lean;
    let ts = 1;

    if (isDragging) {
      tx = dragWorldPos.current.x;
      ty = dragWorldPos.current.y;
      tz = dragWorldPos.current.z;
      ts = 1.06;
    } else if (selected) {
      const cam = state.camera;
      const aspect = state.size.width / state.size.height;
      const tanHalf = Math.tan((38 / 2) * (Math.PI / 180));
      const distFromCam = 2.15;
      const visH = 2 * tanHalf * distFromCam;
      const visW = visH * aspect;
      const sheetMode = state.size.width <= 768;
      let xOff = 0;
      let yOff = -0.05;
      if (!sheetMode) {
        xOff = -Math.min(0.75, (visW / 2) * 0.42);
      } else {
        const sheet = 0.38;
        yOff = (sheet * visH) / 2;
        ts = Math.min(1, (0.62 * visW) / bookDepth, (0.72 * (1 - sheet) * visH) / bookHeight);
      }
      tx = cam.position.x + xOff;
      ty = cam.position.y + yOff + Math.sin(state.clock.elapsedTime * 1.1) * 0.02;
      tz = Math.max(1.45, cam.position.z - distFromCam);
      ry = -Math.PI / 2;
      rz = 0;
    } else if (dragShift.current?.uuids.has(book.uuid)) {
      tx = position[0] + dragShift.current.amount;
    } else if (hovered && !anySelected && !processing && !isModalOpen) {
      ty = shelfY + 0.04;
      tz = position[2] + 0.46;
    }

    if (arriving.current) {
      // дуга: поки далеко — трохи вище за ціль
      const far = Math.hypot(tx - g.position.x, ty - g.position.y, tz - g.position.z);
      ty += Math.min(0.5, far * 0.3);
      if (far < 0.03) arriving.current = false;
    }
    g.position.x += (tx - g.position.x) * k;
    g.position.y += (ty - g.position.y) * k;
    g.position.z += (tz - g.position.z) * k;
    g.rotation.y += (ry - g.rotation.y) * k;
    g.rotation.z += (rz - g.rotation.z) * k;
    g.scale.setScalar(g.scale.x + (ts - g.scale.x) * k);

    // Кінчики закладок висуваються з бокового зрізу, коли взята книжка вже майже повернулась обкладинкою (зріз —
    // праворуч, до нас), і ховаються назад, щойно її відпустили
    const tm = tipsRef.current;
    if (tm) {
      const turned = selected && !isDragging && g.rotation.y < -Math.PI / 2 * TIPS_TURNED;
      const kt = 1 - Math.exp(-Math.min(delta, 0.1) * (turned ? TIPS_OUT_RATE : TIPS_IN_RATE));
      tipsOut.current += ((turned ? 1 : 0) - tipsOut.current) * kt;
      tm.position.z = (1 - tipsOut.current) * TIPS_HIDE;
      tm.visible = tipsOut.current > 0.002;
    }

    // Контактна тінь на дошці зникає, коли книжку вибрано чи перетягують (вона більше не стоїть на дошці)
    const c = contact.current;
    if (c) {
      const cm = c.material as THREE.MeshBasicMaterial;
      cm.opacity += ((selected || isDragging ? 0 : CONTACT_SHADOW_OPACITY) - cm.opacity) * k;
    }

    const m = mesh.current;
    if (m && Array.isArray(m.material)) {
      let target = 1;
      if (anySelected && !selected && !isDragging) target = 0.35;
      dim.current += (target - dim.current) * k;
      const mats = m.material as THREE.MeshStandardMaterial[];
      let bright = dim.current;

      const kt = 1 - Math.exp(-delta * 3.5);
      bookTint.current.lerp(bookTargets.tint, kt);
      bookLift.current += (bookTargets.b.lift - bookLift.current) * kt;
      bookSheen.current += (bookTargets.b.sheen - bookSheen.current) * kt;
      const tint = bookTint.current;
      const lift = bookLift.current;

      for (let i = 0; i < mats.length; i++) {
        const base = baseColors[i] ?? baseColors[0];
        mats[i].color.setRGB(base.r * bright * tint.r * lift, base.g * bright * tint.g * lift, base.b * bright * tint.b * lift);
        if (i === 0 || i === 1 || i === 4) mats[i].envMapIntensity = bookSheen.current;
      }
      ribbonMat.color.setRGB(ribbonBase.r * bright, ribbonBase.g * bright, ribbonBase.b * bright);
      // кінчики — той самий папір, що й зріз: тон теми теж
      tipMat.color.setRGB(bright * tint.r * lift, bright * tint.g * lift, bright * tint.b * lift);
    }
  });

  const geometry = useMemo(() => new RoundedBoxGeometry(width, bookHeight, bookDepth, 2, 0.022), [width, bookHeight, bookDepth]);
  useEffect(() => () => geometry.dispose(), [geometry]);

  // Стрічка-ляссе на книжці, яку зараз читаєш: з верхнього зрізу через край і вниз по корінцю, трохи вбік від назви
  const ribbonGeo = useMemo(() => {
    if (!isRecent) return null;
    const ribbonW = THREE.MathUtils.clamp(width * 0.11, 0.012, 0.022);
    return makeRibbonGeometry({
      width: ribbonW,
      top: bookHeight / 2,
      front: bookDepth / 2,
      inset: 0.09,
      bend: 0.022,
      hang: bookHeight * 0.3,
      notch: ribbonW * 0.8,
      lift: 0.003,
      offsetX: width * 0.22,
    });
  }, [isRecent, width, bookHeight, bookDepth]);
  useEffect(() => () => ribbonGeo?.dispose(), [ribbonGeo]);

  // Кінчики закладок на боковому зрізі (у картці редагування їх можна сховати — тоді список порожній). На полиці зріз
  // дивиться в стінку; видно, коли книжку взяли. Ключ-рядок: масив щоразу новий, а геометрію варто перебудовувати
  // лише тоді, коли закладки справді змінилися.
  const tipsKey = JSON.stringify(book.bookmarkTips ?? []);
  const tipsGeo = useMemo(
    () => makeTabTipsGeometry(JSON.parse(tipsKey) as TabTip[], { width, height: bookHeight, depth: bookDepth }),
    [tipsKey, width, bookHeight, bookDepth]
  );
  useEffect(() => () => tipsGeo?.dispose(), [tipsGeo]);

  return (
    <group ref={group}>
      {/* Контактна тінь: прожектор стоїть попереду полиці, тож тінь книжки падає назад, за неї саму, і з камери
          її не видно. М'яке затемнення навколо основи «садить» книжку на дошку (особливо на світлих темах). */}
      <mesh
        ref={contact}
        position={[0, -bookHeight / 2 + 0.004, 0]}
        rotation={[-Math.PI / 2, 0, 0]}
        renderOrder={1}
        raycast={() => null}
      >
        <planeGeometry args={[width + 0.2, bookDepth + 0.16]} />
        <meshBasicMaterial
          map={getContactShadowTexture()}
          color="#000000"
          transparent
          opacity={0}
          depthWrite={false}
          toneMapped={false}
          polygonOffset
          polygonOffsetFactor={-2}
        />
      </mesh>
      <mesh
        ref={mesh}
        geometry={geometry}
        castShadow
        receiveShadow
        onClick={(e) => {
          if (isModalOpen) return;
          e.stopPropagation();
          if (dragDist.current > 12) return;
          if (isClickBlocked?.()) return;
          if (justDragged.current) {
            justDragged.current = false;
            return;
          }
          onSelect(book.uuid);
        }}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={finishDrag}
        onPointerCancel={finishDrag}
        onPointerOver={(e) => {
          if (isModalOpen) return;
          e.stopPropagation();
          setHovered(true);
        }}
        onPointerOut={() => setHovered(false)}
      >
        <meshStandardMaterial attach="material-0" map={coverTex} roughness={0.52} envMap={bookEnvMap} envMapIntensity={initBook.current.sheen} />
        <meshStandardMaterial attach="material-1" color={cloth} roughness={0.65} envMap={bookEnvMap} envMapIntensity={initBook.current.sheen} />
        <meshStandardMaterial attach="material-2" map={pagesTex.top} roughness={0.9} />
        <meshStandardMaterial attach="material-3" map={pagesTex.bottom} roughness={0.9} />
        <meshStandardMaterial attach="material-4" map={spineTex} roughness={0.44} envMap={bookEnvMap} envMapIntensity={initBook.current.sheen * 1.3} />
        <meshStandardMaterial attach="material-5" map={pagesTex.fore} roughness={0.9} />
      </mesh>
      {isRecent && !processing && ribbonGeo && (
        <mesh geometry={ribbonGeo} material={ribbonMat} castShadow receiveShadow raycast={() => null} />
      )}
      {!processing && tipsGeo && (
        <mesh
          ref={tipsRef}
          geometry={tipsGeo}
          material={tipMat}
          position={TIPS_HIDDEN_POS}
          visible={false}
          castShadow
          receiveShadow
          raycast={() => null}
        />
      )}
    </group>
  );
}

interface UploadPlaceholderProps {
  target: ClosetUploadTarget;
  hidden: boolean;
  onUpload: (target: ShelfUploadTarget) => void;
  dragDist: React.MutableRefObject<number>;
  themeId: string;
  onHoldStart?: HoldStart;
  onHoverKind?: HoverKind;
  isClickBlocked: () => boolean;
}

function UploadPlaceholder({ target, hidden, onUpload, dragDist, themeId, onHoldStart, onHoverKind, isClickBlocked }: UploadPlaceholderProps) {
  const [hovered, setHovered] = useState(false);
  const bookHeight = BOOK_HEIGHT * 0.94;
  const y = target.y;
  const shelfY = y - (BOOK_HEIGHT - bookHeight) / 2;
  const geometry = useMemo(() => new RoundedBoxGeometry(target.width, bookHeight, BOOK_DEPTH, 2, 0.02), [target.width, bookHeight]);
  useEffect(() => () => geometry.dispose(), [geometry]);

  const ghostTex = useMemo(() => {
    const t = new THREE.CanvasTexture(makeUploadGhostCanvas());
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 8;
    return t;
  }, []);
  useEffect(() => () => ghostTex.dispose(), [ghostTex]);

  return (
    <group>
      <mesh
        position={[target.hitX, y, BOOK_DEPTH / 2 + 0.1]}
        onPointerOver={(e) => {
          e.stopPropagation();
          if (!hidden) {
            setHovered(true);
            onHoverKind?.('add-divider', e);
          }
        }}
        onPointerMove={(e) => {
          if (!hidden) onHoverKind?.('add-divider', e);
        }}
        onPointerOut={() => {
          setHovered(false);
          onHoverKind?.(null);
        }}
        onPointerDown={(e) => {
          if (hidden || e.button !== 0) return;
          e.stopPropagation();
          // Коротке клацання — нова книжка; затиснути — перегородка в цьому місці полиці
          onHoldStart?.(e, 'add-divider', { row: target.row, x: e.point.x });
        }}
        onClick={(e) => {
          e.stopPropagation();
          if (hidden || dragDist.current > 12 || isClickBlocked()) return;
          onUpload({ shelfSlotId: null, row: target.row, col: target.sectionId, label: null });
        }}
      >
        <boxGeometry args={[target.hitWidth, BOOK_HEIGHT, 0.16]} />
        <meshBasicMaterial transparent opacity={0} depthWrite={false} />
      </mesh>
      <group position={[target.x, shelfY, 0]}>
        <mesh geometry={geometry} position={[0, 0, 0.03]}>
          <meshStandardMaterial color={getShelfTheme(themeId).ghost} roughness={0.78} transparent opacity={hovered && !hidden ? 0.14 : 0} depthWrite={false} />
        </mesh>
        <mesh position={[0, 0, BOOK_DEPTH / 2 + 0.064]}>
          <planeGeometry args={[target.width, bookHeight]} />
          <meshBasicMaterial map={ghostTex} color={getShelfTheme(themeId).ghost} transparent opacity={hovered && !hidden ? 0.95 : 0} depthWrite={false} toneMapped={false} />
        </mesh>
      </group>
    </group>
  );
}

function ThemeLights({ themeId, caseTop, centerX, isReading }: any) {
  const ambientRef = useRef<THREE.AmbientLight>(null);
  const keyRef = useRef<THREE.SpotLight>(null);
  const fillRef = useRef<THREE.DirectionalLight>(null);
  const bounceRef = useRef<THREE.PointLight>(null);
  const init = useRef(getShelfTheme(loadShelfThemePref()).lights);
  // Карта тіней: 4096 вдвічі чіткіша за 2048 по кожній осі, але не більше, ніж дозволяє відеокарта
  const maxTexture = useThree((s) => s.gl.capabilities.maxTextureSize);
  const shadowSize = Math.min(4096, maxTexture || 2048);
  const targets = useMemo(() => {
    const l = getShelfTheme(themeId).lights;
    return {
      l,
      ambient: new THREE.Color(l.ambient.color),
      key: new THREE.Color(l.key.color),
      fill: new THREE.Color(l.fill.color),
      bounce: new THREE.Color(l.bounce.color),
    };
  }, [themeId]);

  useFrame((_, delta) => {
    const k = 1 - Math.exp(-delta * 3.5);
    const ease = (light: any, target: any, color: any) => {
      if (!light) return;
      light.color.lerp(color, k);
      light.intensity += (target.intensity - light.intensity) * k;
    };
    ease(ambientRef.current, targets.l.ambient, targets.ambient);
    ease(keyRef.current, targets.l.key, targets.key);
    ease(fillRef.current, targets.l.fill, targets.fill);
    ease(bounceRef.current, targets.l.bounce, targets.bounce);
  });

  // Шафа може рости в будь-який бік: прожектор світить у її центр, а не в початок координат
  useEffect(() => {
    const key = keyRef.current;
    if (!key) return;
    key.target.position.set(centerX, (caseTop + FLOOR_Y) / 2, 0);
    key.target.updateMatrixWorld();
  }, [centerX, caseTop]);

  return (
    <>
      <ambientLight ref={ambientRef} intensity={init.current.ambient.intensity} color={init.current.ambient.color} />
      <spotLight
        ref={keyRef}
        position={[centerX + 1.3, caseTop - 0.25, 5.4]}
        angle={1.15}
        penumbra={0.9}
        decay={0}
        intensity={init.current.key.intensity}
        color={init.current.key.color}
        castShadow={!isReading}
        shadow-mapSize={[shadowSize, shadowSize]}
        // Кут конуса світла 1.15 рад дає камеру тіні ≈132°: пікселі тіні дуже грубі. `focus` звужує лише камеру тіні
        // (до ≈112°), а сам конус світла лишається тим самим. Тісні near/far покращують точність глибини, а
        // normalBias прибирає «драбинки» на межі тіні, тож bias можна зменшити.
        shadow-focus={0.85}
        shadow-camera-near={1.5}
        shadow-camera-far={16}
        shadow-bias={-0.0002}
        shadow-normalBias={0.006}
      />
      <directionalLight ref={fillRef} position={[-4, 1.2, 3.5]} intensity={init.current.fill.intensity} color={init.current.fill.color} />
      <pointLight ref={bounceRef} position={[centerX, -0.4, 4.5]} decay={0} intensity={init.current.bounce.intensity} color={init.current.bounce.color} />
    </>
  );
}

function SelectionLight({ active, themeId }: any) {
  const ref = useRef<THREE.PointLight>(null);
  const tint = useMemo(() => new THREE.Color(getShelfTheme(themeId).lights.key.color), [themeId]);
  useFrame((state, delta) => {
    const l = ref.current;
    if (!l) return;
    const k = 1 - Math.exp(-delta * 7);
    l.intensity += ((active ? 2.1 : 0) - l.intensity) * k;
    l.color.lerp(tint, 1 - Math.exp(-delta * 3.5));
    const cam = state.camera;
    l.position.set(cam.position.x, cam.position.y + 0.55, cam.position.z - 1.0);
  });
  return <pointLight ref={ref} intensity={0} decay={2} color="#f2e6d2" />;
}

function ThemeBackdrop({ room }: { room: string }) {
  const target = useMemo(() => new THREE.Color(room), [room]);
  useFrame((state, delta) => {
    const bg = state.scene.background;
    if (bg instanceof THREE.Color) bg.lerp(target, 1 - Math.exp(-delta * 3.5));
  });
  return null;
}

interface ViewBounds {
  left: number;
  right: number;
  top: number;
}

interface CameraRigProps {
  focused: boolean;
  isReading: boolean;
  /** Зовнішні межі шафи (зі стінками й кришкою). */
  bounds: ViewBounds;
  /** Де стоять книжки — під них підбирається перший кадр; null — порожня шафа. */
  content: { minX: number; maxX: number; minY: number; maxY: number } | null;
  /** Куди «нахилити» перший кадр (до книжок, ближче до останньої читаної). */
  openFocus: { x: number; y: number } | null;
  isModalOpen?: boolean;
  /** Під час розтягування камера стоїть, щоб край ішов точно за мишею. */
  frozen: boolean;
  /** Колонка ліворуч (накладна посилки): кадр зсувається праворуч від її правого краю */
  insetRef?: React.RefObject<HTMLElement | null>;
  /** Посилка в кадрі: ближче за PARCEL_MIN_ZOOM не наближаємо */
  parcelOpen?: boolean;
}

function CameraRig({ focused, isReading, bounds, content, openFocus, isModalOpen, frozen, insetRef, parcelOpen = false }: CameraRigProps) {
  const { camera, gl, size } = useThree();
  /** Зсув кадру праворуч (px), коли ліворуч відкрита посилка: книжки не ховаються за накладною й коробкою */
  const insetShift = useRef(0);
  const insetProbe = useMemo(() => new THREE.Vector3(), []);
  const zoom = useRef<number | null>(null);
  const userZoomed = useRef(false);
  const openLean = useRef(1);
  const leanReleased = useRef(false);
  const lastPointer = useRef<{ x: number; y: number } | null>(null);
  const openFocusRef = useRef(openFocus);
  openFocusRef.current = openFocus;
  const frozenRef = useRef(frozen);
  frozenRef.current = frozen;
  const parcelOpenRef = useRef(parcelOpen);
  parcelOpenRef.current = parcelOpen;

  const tanHalf = Math.tan((38 / 2) * (Math.PI / 180));
  const aspect = size.width / size.height;
  // Видима частина кімнати: шафа, трохи стіни довкола й смуга підлоги
  const viewLeft = bounds.left - ROOM_MARGIN_X;
  const viewRight = bounds.right + ROOM_MARGIN_X;
  const viewTop = bounds.top + ROOM_MARGIN_TOP;
  const viewBottom = FLOOR_Y - FLOOR_REVEAL;
  const centerX = (viewLeft + viewRight) / 2;
  const centerY = (viewTop + viewBottom) / 2;
  const viewW = viewRight - viewLeft;
  const viewH = viewTop - viewBottom;

  // Найдальше можна відійти так, щоб уся шафа зі стіною вмістилася в кадр
  const maxZoom = useMemo(() => {
    const zForWidth = viewW / 2 / (tanHalf * aspect);
    const zForHeight = viewH / 2 / tanHalf;
    return THREE.MathUtils.clamp(Math.max(zForWidth, zForHeight), MIN_ZOOM + 0.5, MAX_ROOM_ZOOM);
  }, [viewW, viewH, tanHalf, aspect]);
  const maxZoomRef = useRef(maxZoom);
  maxZoomRef.current = maxZoom;

  // Перший кадр — під книжки, але не тісніше, ніж ~два колишні відсіки на дві полиці (інакше кілька
  // книжок на широкій полиці дають надто близький кадр без жодного оточення)
  const fitZ = useMemo(() => {
    const box = content ?? { minX: bounds.left, maxX: bounds.right, minY: FLOOR_Y, maxY: bounds.top };
    const w = Math.max(box.maxX - box.minX, 4.9);
    const h = Math.max(box.maxY - box.minY, 2.5);
    const zForWidth = (w / 2 + 0.55) / (tanHalf * aspect);
    const zForHeight = h / 2 / tanHalf + 0.9;
    return THREE.MathUtils.clamp(Math.max(zForWidth, zForHeight), MIN_ZOOM, maxZoom);
  }, [content, bounds.left, bounds.right, bounds.top, tanHalf, aspect, maxZoom]);

  const fitZRef = useRef(fitZ);
  fitZRef.current = fitZ;

  const preFocusZoom = useRef<number | null>(null);

  useEffect(() => {
    if (!userZoomed.current && !focused && !isReading) zoom.current = fitZ;
  }, [fitZ, focused, isReading]);

  useEffect(() => {
    if (focused && !isReading) {
      preFocusZoom.current = zoom.current ?? fitZ;
      zoom.current = Math.max(fitZ, 5.2);
    } else if (preFocusZoom.current !== null && !isReading) {
      zoom.current = preFocusZoom.current;
      preFocusZoom.current = null;
    }
  }, [focused, fitZ, isReading]);

  useEffect(() => {
    const el = gl.domElement;
    const onWheel = (e: WheelEvent) => {
      if (isModalOpen || isReading) return;
      e.preventDefault();
      userZoomed.current = true;
      leanReleased.current = true;
      const minZ = nearestZoom(focused, parcelOpenRef.current, fitZRef.current);
      zoom.current = THREE.MathUtils.clamp((zoom.current ?? 6) + e.deltaY * 0.005 * Math.max(1, (zoom.current ?? 6) / 8), minZ, maxZoomRef.current);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [gl, isModalOpen, focused, isReading]);

  useFrame((state, delta) => {
    if (isModalOpen || isReading || frozenRef.current) return;

    const minZ = nearestZoom(focused, parcelOpenRef.current, fitZRef.current);
    // посилку відкрили, коли шафа була ближче: відходимо до межі (і зум людини теж — без «мертвої зони» коліщатка)
    if (parcelOpenRef.current && !focused && zoom.current !== null && zoom.current < minZ) zoom.current = minZ;
    let z = THREE.MathUtils.clamp(zoom.current ?? fitZ, minZ, maxZoomRef.current);
    if (focused) z = Math.max(z, FOCUSED_MIN_ZOOM);

    // Посилка відкрита: ліва колонка (накладна й коробка) зайнята. Книжки мають уміститися праворуч від неї —
    // якщо ні, камера відходить рівно настільки, щоб умістилися (вибраний зум людини не чіпаємо: лише цей кадр)
    const insetEl = insetRef?.current;
    const inset = insetEl ? Math.max(0, screenRect(insetEl).right - gl.domElement.getBoundingClientRect().left + 16) : 0;
    if (inset > 0 && content) {
      const freeW = Math.max(80, size.width - inset - 24);
      const zFree = ((content.maxX - content.minX) / 2 + 0.3) / (tanHalf * (freeW / size.height));
      z = Math.max(z, Math.min(zFree, maxZoomRef.current));
    }

    const visHalfH = tanHalf * z;
    const visHalfW = visHalfH * aspect;
    const rangeX = Math.max(0, viewW / 2 - visHalfW);
    const rangeY = Math.max(0, viewH / 2 - visHalfH);

    const zoomInGlobal = THREE.MathUtils.clamp((maxZoomRef.current - z) / Math.max(0.001, maxZoomRef.current - minZ), 0, 1);
    const k = 1 - Math.exp(-delta * (4 - 2 * zoomInGlobal));

    const prev = lastPointer.current;
    if (prev) {
      if (Math.abs(state.pointer.x - prev.x) > 0.002 || Math.abs(state.pointer.y - prev.y) > 0.002) {
        leanReleased.current = true;
      }
    }
    lastPointer.current = { x: state.pointer.x, y: state.pointer.y };

    const focus = openFocusRef.current;
    const leanTarget = leanReleased.current || !focus ? 0 : 1;
    openLean.current += (leanTarget - openLean.current) * (1 - Math.exp(-delta * 2));

    const gaze = focused ? 0.18 : 1;
    const curve = (v: number) => THREE.MathUtils.lerp(v, v * v * v * v * v, zoomInGlobal);
    let tx = centerX + curve(state.pointer.x) * rangeX * gaze;
    let ty = centerY + curve(state.pointer.y) * rangeY * gaze;
    if (focus && openLean.current > 0.001) {
      const fx = THREE.MathUtils.clamp(focus.x, centerX - rangeX, centerX + rangeX);
      const fy = THREE.MathUtils.clamp(focus.y, centerY - rangeY, centerY + rangeY);
      tx = THREE.MathUtils.lerp(tx, fx, openLean.current);
      ty = THREE.MathUtils.lerp(ty, fy, openLean.current);
    }

    camera.position.x += (tx - camera.position.x) * k;
    camera.position.y += (ty - camera.position.y) * k;
    camera.position.z += (z - camera.position.z) * k;
    camera.lookAt(camera.position.x, camera.position.y, 0);

    // Як стіл від шухляди пошуку: кадр зсувається праворуч рівно настільки, щоб жодна книжка не була під накладною
    // (і не далі, ніж дозволяє правий край екрана). Міряємо, де книжки без зсуву, за справжньою проєкцією.
    const cam = camera as THREE.PerspectiveCamera;
    let wantShift = 0;
    if (inset > 0 && content) {
      cam.clearViewOffset();
      cam.updateMatrixWorld();
      const midY = (content.minY + content.maxY) / 2;
      const toPx = (x: number) => ((insetProbe.set(x, midY, BOOK_DEPTH / 2).project(cam).x + 1) / 2) * size.width;
      const left = toPx(content.minX - 0.06);
      const right = toPx(content.maxX + 0.06);
      wantShift = Math.max(0, Math.min(inset - left, size.width - 16 - right));
    }
    insetShift.current += (wantShift - insetShift.current) * (1 - Math.exp(-delta * 7));
    if (wantShift === 0 && insetShift.current < 0.5) insetShift.current = 0;
    if (insetShift.current > 0) cam.setViewOffset(size.width, size.height, -insetShift.current, 0, size.width, size.height);
    else if (cam.view?.enabled) cam.clearViewOffset();
  });

  return null;
}

/** Камера й полотно для розрахунків поза Canvas (розтягування шафи мишею). */
function ThreeHandles({ handles }: { handles: React.MutableRefObject<{ camera: THREE.Camera; dom: HTMLElement } | null> }) {
  const { camera, gl } = useThree();
  useEffect(() => {
    handles.current = { camera, dom: gl.domElement };
    return () => {
      handles.current = null;
    };
  }, [camera, gl, handles]);
  return null;
}

export const BookShelf3D: React.FC<BookShelf3DProps> = ({
  books,
  closet,
  onClosetChange,
  wallpaper,
  shelfTheme: shelfThemeProp,
  loading,
  showProgress,
  progressMap,
  translationProgress,
  currentUserId,
  isModalOpen,
  onRead,
  onDelete,
  onEdit,
  onUploadToSlot,
  onMoveBook,
  onReadingStateChange,
  onProgressChange,
  onOpenControls,
  parcel,
  onParcel,
  onParcelStageDone,
  onParcelBigger,
  parcelStampCursor,
  parcelStampApi,
  arrivals,
  parcelInsetRef,
  dockRef,
}) => {
  const { t } = useI18n();
  const [spineRatios, setSpineRatios] = useState<Map<string, number>>(new Map());
  // посилка: сітки книжок (копія летить у коробку) і точка коробки (звідти вилітають отримані книжки)
  const bookMeshes = useRef(new Map<string, THREE.Mesh>());
  const registerBookMesh = useCallback((uuid: string, mesh: THREE.Mesh | null) => {
    if (mesh) bookMeshes.current.set(uuid, mesh);
    else bookMeshes.current.delete(uuid);
  }, []);
  const getBookMesh = useCallback((uuid: string) => bookMeshes.current.get(uuid) ?? null, []);
  const parcelAnchor = useRef<THREE.Vector3 | null>(null);
  const [selectedUuid, setSelectedUuid] = useState<string | null>(null);
  const [readingBook, setReadingBook] = useState<BookRecord | null>(null);
  const [parsingProgress, setParsingProgress] = useState<number | null>(null);

  const turnNextRef = useRef<(() => void) | null>(null);
  const turnPrevRef = useRef<(() => void) | null>(null);
  const jumpToPageRef = useRef<((page: number) => void) | null>(null);
  const searchJumpRef = useRef<((page: number) => void) | null>(null);
  const searchPanelRef = useRef<HTMLDivElement>(null);

  // Пошук у книжці (Ctrl+F або «⋮» у доку читання)
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchFocus, setSearchFocus] = useState(0);
  const [searchHighlights, setSearchHighlights] = useState<Map<number, PageHighlight[]> | null>(null);
  const searchOpenRef = useRef(searchOpen);
  searchOpenRef.current = searchOpen;
  /** Лівий аркуш розвороту, що зараз розгорнутий */
  const readingSpreadRef = useRef(0);
  /** Розворот, на якому закрили пошук: підсвітка лишається, доки з нього не перегорнули */
  const searchKeptOnRef = useRef<number | null>(null);

  useEffect(() => {
    setSearchOpen(false);
    setSearchQuery('');
    setSearchHighlights(null);
    searchKeptOnRef.current = null;
    setNotesOpen(false);
  }, [readingBook?.uuid]);

  // Шухляда «Нотатки в книжці» (L, «⋮»): на місці пошуку, тож відкрита щонайбільше одна з двох
  const [notesOpen, setNotesOpen] = useState(false);

  const openSearch = useCallback(() => {
    setNotesOpen(false);
    setSearchOpen(true);
    setSearchFocus((n) => n + 1);
  }, []);

  const closeSearch = useCallback(() => {
    setSearchOpen(false);
    searchKeptOnRef.current = readingSpreadRef.current;
  }, []);

  const handleSearchJump = useCallback((page: number) => {
    searchJumpRef.current?.(page);
  }, []);

  // Закладки-язички: ставляться на розворот (B чи «⋮»), зберігаються в записі книги
  const [bookmarks, setBookmarks] = useState<Bookmark[]>([]);
  const bookmarksRef = useRef(bookmarks);
  bookmarksRef.current = bookmarks;
  const readingBookRef = useRef(readingBook);
  readingBookRef.current = readingBook;
  /** Лівий аркуш поточного розвороту — для підпису «Закласти / Прибрати» в меню */
  const [readingSpread, setReadingSpread] = useState(0);
  // Скільки лишилося до кінця розділу — за власною швидкістю читання (підпис у доку)
  const timeLeft = useReadingTimeLeft(readingBook, readingSpread);

  // лише коли відкрили іншу книгу (запис — з ref: він той самий, що й на цьому рендері)
  useEffect(() => {
    const book = readingBookRef.current;
    if (!book) {
      setBookmarks([]);
      return;
    }
    // Книгу могли перевьорстати (нова розмітка): закладки знаходимо за текстом і зберігаємо нові сторінки
    const { bookmarks: list, changed } = relocateBookmarks(book.bookmarks ?? [], book.parsedPages ?? []);
    setBookmarks(list);
    if (changed && book.id != null) void db.books.update(book.id, { bookmarks: list });
  }, [readingBook?.uuid]);

  const toggleBookmarkHere = useCallback(() => {
    const book = readingBookRef.current;
    if (!book) return;
    const next = toggleBookmark(bookmarksRef.current, readingSpreadRef.current, book.parsedPages ?? [], Date.now());
    setBookmarks(next);
    if (book.id != null) void db.books.update(book.id, { bookmarks: next });
  }, []);

  // ── Нотатки: маркер, підкреслення, закреслення, ручка й гумка (клавіші H U X P E, док читання) ──
  const [tool, setTool] = useState<AnnotationTool | null>(null);
  const [toolColors, setToolColors] = useState<Record<ColorTool, string>>(DEFAULT_TOOL_COLORS);
  const [annotations, setAnnotations] = useState<Annotation[]>([]);
  /** Виділення, яке зараз тягнуть інструментом (діапазон тексту книжки) */
  const [selection, setSelection] = useState<{ start: number; end: number } | null>(null);
  const annotationsRef = useRef(annotations);
  annotationsRef.current = annotations;
  const toolRef = useRef(tool);
  toolRef.current = tool;
  /** З чим Ctrl+E вмикає нотатки: останній інструмент, яким позначали (гумку не запам'ятовуємо) */
  const lastToolRef = useRef<AnnotationTool>('highlight');
  useEffect(() => {
    if (tool && tool !== 'eraser') lastToolRef.current = tool;
  }, [tool]);
  const toolColorsRef = useRef(toolColors);
  toolColorsRef.current = toolColors;
  /** Кроки для Ctrl+Z: які позначки додано (прибрати) чи стерто (повернути); один прохід гумки — один крок */
  const undoRef = useRef<{ added?: Annotation[]; removed?: Annotation[]; eraseStroke?: number }[]>([]);
  /** Новий список позначок — одразу і в ref: гумка за один рух миші може зачепити ту саму позначку кілька разів */
  const commitAnnotations = useCallback((next: Annotation[]) => {
    annotationsRef.current = next;
    setAnnotations(next);
  }, []);

  // Текст книжки так, як його читають (той самий індекс, що й для пошуку): у ньому живуть текстові позначки
  const readingPages = readingBook?.parsedPages;
  const textIndex = useMemo(() => (readingPages && readingPages.length > 0 ? buildSearchIndex(readingPages) : null), [readingPages]);
  const textIndexRef = useRef(textIndex);
  textIndexRef.current = textIndex;

  // Відкрили книжку — її позначки; після перевьорстки знаходимо їх на нових місцях і зберігаємо
  useEffect(() => {
    setTool(null);
    setSelection(null);
    undoRef.current = [];
    const uuid = readingBook?.uuid;
    if (!uuid) {
      setAnnotations([]);
      return;
    }
    let alive = true;
    loadAnnotations(uuid)
      .then((list) => {
        if (!alive) return;
        const index = textIndexRef.current;
        if (index && list.length > 0) {
          const { annotations: placed, changed } = relocateAnnotations(index, readingBookRef.current?.parsedPages ?? [], list);
          setAnnotations(placed);
          if (changed.length > 0) void putAnnotations(changed);
        } else {
          setAnnotations(list);
        }
      })
      .catch((err) => console.warn('Не вдалося прочитати позначки:', err));
    return () => {
      alive = false;
    };
  }, [readingBook?.uuid]);

  const addAnnotations = useCallback(
    (list: Annotation[]) => {
      if (list.length === 0) return;
      commitAnnotations([...annotationsRef.current, ...list]);
      undoRef.current.push({ added: list });
      void putAnnotations(list);
    },
    [commitAnnotations]
  );

  /** Стерти позначки; ті, що стерто тим самим проходом гумки (eraseStroke), скасовуються разом */
  const removeAnnotations = useCallback(
    (list: Annotation[], eraseStroke?: number) => {
      const ids = new Set(list.map((a) => a.id));
      const removed = annotationsRef.current.filter((a) => ids.has(a.id));
      if (removed.length === 0) return;
      commitAnnotations(annotationsRef.current.filter((a) => !ids.has(a.id)));
      const last = undoRef.current[undoRef.current.length - 1];
      if (eraseStroke != null && last?.removed && last.eraseStroke === eraseStroke) last.removed.push(...removed);
      else undoRef.current.push({ removed, eraseStroke });
      void deleteAnnotations(removed.map((a) => a.id));
    },
    [commitAnnotations]
  );

  /** Ctrl+Z: прибрати останню позначку або повернути стерте */
  const undoAnnotation = useCallback(() => {
    const step = undoRef.current.pop();
    if (!step) return;
    if (step.added) {
      const ids = new Set(step.added.map((a) => a.id));
      commitAnnotations(annotationsRef.current.filter((a) => !ids.has(a.id)));
      void deleteAnnotations(Array.from(ids));
    }
    if (step.removed) {
      const back = step.removed;
      const ids = new Set(back.map((a) => a.id));
      commitAnnotations([...annotationsRef.current.filter((a) => !ids.has(a.id)), ...back]);
      void putAnnotations(back);
    }
  }, [commitAnnotations]);

  // Виділення побуквенно міняється на кожній букві: сторінку з ним перемальовуємо не частіше за раз на кадр
  const pendingSelection = useRef<{ start: number; end: number } | null>(null);
  const selectionFrame = useRef(0);
  useEffect(() => () => cancelAnimationFrame(selectionFrame.current), []);

  // Картка нотатки на полях: нова (до виділеного тексту) чи наявна (клік по ній на сторінці або в шухляді).
  // seq — номер відкриття: картка, що ще зникає, не оживає для іншої нотатки зі старим текстом
  const [noteCard, setNoteCard] = useState<
    | { mode: 'new'; range: { start: number; end: number }; color: string; seq: number }
    | { mode: 'edit'; id: string; seq: number }
    | null
  >(null);
  const noteCardRef = useRef(noteCard);
  noteCardRef.current = noteCard;
  const noteCardSeq = useRef(0);

  const handleTextDrag = useCallback(
    (anchor: TextPos, focus: TextPos, done: boolean) => {
      const index = textIndexRef.current;
      const book = readingBookRef.current;
      const kind = toolRef.current;
      if (!index || !book || (kind !== 'highlight' && kind !== 'underline' && kind !== 'strike' && kind !== 'note')) {
        cancelAnimationFrame(selectionFrame.current);
        selectionFrame.current = 0;
        setSelection(null);
        return;
      }
      // Нотатка: виділене лишається на сторінці, поки пишуть у картці
      if (kind === 'note' && done) {
        cancelAnimationFrame(selectionFrame.current);
        selectionFrame.current = 0;
        const range = selectionBetween(index, anchor, focus);
        setSelection(range);
        if (range) setNoteCard({ mode: 'new', range, color: toolColorsRef.current.note, seq: ++noteCardSeq.current });
        return;
      }
      const range = selectionBetween(index, anchor, focus);
      if (!done) {
        pendingSelection.current = range;
        if (!selectionFrame.current) {
          selectionFrame.current = requestAnimationFrame(() => {
            selectionFrame.current = 0;
            const next = pendingSelection.current;
            setSelection((prev) => (prev && next && prev.start === next.start && prev.end === next.end ? prev : next));
          });
        }
        return;
      }
      cancelAnimationFrame(selectionFrame.current);
      selectionFrame.current = 0;
      setSelection(null);
      if (range) addAnnotations([makeTextAnnotation(index, book.uuid, kind, toolColorsRef.current[kind], range.start, range.end, Date.now())]);
    },
    [addAnnotations]
  );

  const closeNoteCard = useCallback(() => {
    setNoteCard(null);
    setSelection(null);
  }, []);

  /** Зберегти нотатку з картки: нову — як позначку, наявну — з новим текстом */
  const saveNote = useCallback(
    (text: string) => {
      const card = noteCardRef.current;
      const index = textIndexRef.current;
      const book = readingBookRef.current;
      if (!card || !book) return;
      if (card.mode === 'new') {
        if (index) {
          const note: TextAnnotation = {
            ...makeTextAnnotation(index, book.uuid, 'note', card.color, card.range.start, card.range.end, Date.now()),
            note: text,
          };
          addAnnotations([note]);
        }
      } else {
        const current = annotationsRef.current.find((a) => a.id === card.id);
        if (current && current.kind === 'note') {
          const updated: TextAnnotation = { ...current, note: text };
          commitAnnotations(annotationsRef.current.map((a) => (a.id === updated.id ? updated : a)));
          void putAnnotations([updated]);
        }
      }
      setNoteCard(null);
      setSelection(null);
    },
    [addAnnotations, commitAnnotations]
  );

  const deleteNote = useCallback(() => {
    const card = noteCardRef.current;
    if (card?.mode !== 'edit') return;
    const current = annotationsRef.current.find((a) => a.id === card.id);
    if (current) removeAnnotations([current]);
    setNoteCard(null);
  }, [removeAnnotations]);

  const openNote = useCallback((id: string) => {
    setSelection(null);
    const open = noteCardRef.current;
    // ця сама нотатка вже відкрита — лишаємо картку з усім, що в ній набрали
    if (open?.mode === 'edit' && open.id === id) return;
    setNoteCard({ mode: 'edit', id, seq: ++noteCardSeq.current });
  }, []);

  /** Клік по тексту без інструмента: якщо там нотатка — відкрити найновішу */
  const handleNoteAt = useCallback(
    (pos: TextPos): boolean => {
      const index = textIndexRef.current;
      if (!index) return false;
      const off = offsetAt(index, pos);
      if (off == null) return false;
      const notes = [...textAnnotationsAt(annotationsRef.current, off), ...textAnnotationsAt(annotationsRef.current, off - 1)]
        .filter((a) => a.kind === 'note')
        .sort((a, b) => b.createdAt - a.createdAt);
      if (notes.length === 0) return false;
      openNote(notes[0].id);
      return true;
    },
    [openNote]
  );

  /** Цитата позначки так, як вона в книжці (якщо текст на місці), інакше — збережена */
  const quoteOf = useCallback(
    (a: Annotation): string => {
      if (a.kind === 'ink') return '';
      return textIndex && isPlaced(textIndex, a) ? textIndex.text.slice(a.start, a.end) : a.quote;
    },
    [textIndex]
  );

  const toggleNotesPanel = useCallback(() => {
    setNotesOpen((open) => {
      if (!open) setSearchOpen(false);
      return !open;
    });
  }, []);

  /** Перейти з шухляди до позначки (стрічка стає «↩ НАЗАД»); нотатку ще й відкрити */
  const jumpToAnnotation = useCallback(
    (a: Annotation) => {
      searchJumpRef.current?.(a.page);
      if (a.kind === 'note') openNote(a.id);
    },
    [openNote]
  );

  /** Усі позначки книжки — у файл Markdown («Назва — нотатки.md») */
  const exportNotes = useCallback(() => {
    const book = readingBookRef.current;
    if (!book) return;
    const r = t.reader;
    const md = notesMarkdown(book.title, book.author, groupByChapter(annotationsRef.current, book.toc), quoteOf, {
      page: r.notesPage,
      kinds: r.notesKinds,
      ink: r.notesInk,
      beforeChapters: r.notesBeforeChapters,
    });
    const safeTitle = (book.title || 'Ovid').replace(/[\\/:*?"<>|]+/g, ' ').trim().slice(0, 80);
    const url = URL.createObjectURL(new Blob([md], { type: 'text/markdown;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `${safeTitle} — ${r.notesFileSuffix}.md`;
    link.style.display = 'none';
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 60 * 1000);
  }, [quoteOf, t]);

  const noteCardData = useMemo(() => {
    if (!noteCard) return null;
    if (noteCard.mode === 'new') {
      return {
        key: noteCard.seq,
        quote: textIndex ? textIndex.text.slice(noteCard.range.start, noteCard.range.end) : '',
        initial: '',
        isNew: true,
        color: noteCard.color,
      };
    }
    const a = annotations.find((x) => x.id === noteCard.id);
    if (!a || a.kind !== 'note') return null;
    return { key: noteCard.seq, quote: quoteOf(a), initial: a.note ?? '', isNew: false, color: a.color };
  }, [noteCard, annotations, textIndex, quoteOf]);

  // Шухляди й картка закриваються плавно: ще мить на екрані з класом closing
  const searchShown = usePresence(!!readingBook && searchOpen, PANEL_EXIT_MS);
  const notesShown = usePresence(!!readingBook && notesOpen && !searchOpen, PANEL_EXIT_MS);
  const noteCardShown = usePresence(readingBook ? noteCardData : null, PANEL_EXIT_MS);

  const handleInkStroke = useCallback(
    (page: number, points: number[]) => {
      const book = readingBookRef.current;
      if (!book || toolRef.current !== 'pen') return;
      const pts = simplifyStroke(points, PAGE_FRAME.canvasWidth, PAGE_FRAME.canvasHeight);
      if (pts.length < 4) return;
      addAnnotations([makeInkAnnotation(book.uuid, book.parsedPages ?? [], page, toolColorsRef.current.pen, PEN_WIDTH, pts, Date.now())]);
    },
    [addAnnotations]
  );

  /** Гумка: стирає те, по чому провели, — позначку під словом і штрихи поруч */
  const handleErase = useCallback(
    (page: number, pos: TextPos | null, x: number, y: number, stroke?: number, noteId?: string | null) => {
      const index = textIndexRef.current;
      const list = annotationsRef.current;
      const hits = new Map<string, Annotation>();
      // гумкою по нотатці на полях — стерти й нотатку
      const marginNote = noteId ? list.find((a) => a.id === noteId) : undefined;
      if (marginNote) hits.set(marginNote.id, marginNote);
      if (index && pos?.onLine) {
        const off = offsetAt(index, pos);
        if (off != null) {
          // курсор — між символами: позначка може бути й ліворуч, і праворуч від нього
          for (const a of textAnnotationsAt(list, off)) hits.set(a.id, a);
          for (const a of textAnnotationsAt(list, off - 1)) hits.set(a.id, a);
        }
      }
      for (const a of inkNear(list, page, x, y, 10, PAGE_FRAME.canvasWidth, PAGE_FRAME.canvasHeight)) hits.set(a.id, a);
      if (hits.size > 0) removeAnnotations(Array.from(hits.values()), stroke);
    },
    [removeAnnotations]
  );

  const chooseTool = useCallback((next: AnnotationTool | null) => {
    setSelection(null);
    setTool(next);
  }, []);

  const chooseToolColor = useCallback((which: ColorTool, color: string) => {
    setToolColors((prev) => ({ ...prev, [which]: color }));
  }, []);

  // Позначки на сторінках столу: спершу збережені, далі те, що тягнуть зараз, зверху — знайдене пошуком
  const annotationMarksMap = useMemo(
    () => (textIndex && annotations.length > 0 ? annotationMarks(textIndex, annotations) : null),
    [textIndex, annotations]
  );
  const selectionMarks = useMemo(() => {
    if (!textIndex || !selection || !tool || tool === 'pen' || tool === 'eraser') return null;
    return rangeHighlights(textIndex, selection.start, selection.end, { kind: tool, color: toolColors[tool] });
  }, [textIndex, selection, tool, toolColors]);
  const deskHighlights = useMemo(
    () => mergeMarks(annotationMarksMap, selectionMarks, searchHighlights),
    [annotationMarksMap, selectionMarks, searchHighlights]
  );
  const inkMap = useMemo(() => (annotations.some((a) => a.kind === 'ink') ? inkByPage(annotations) : null), [annotations]);

  // Док читання сам ховається через 10 с; ↓ ховає одразу, ↑ чи клавіші інструмента (Ctrl+F) показують знову
  const {
    visible: dockVisible,
    show: showDock,
    hide: hideDock,
    setHeld: setDockHeld,
  } = useAutoHide(!!readingBook, READING_DOCK_AUTOHIDE_MS, readingBook?.uuid);

  // Док тримають миша й меню, а ще увімкнений інструмент нотаток: видно, що ввімкнено і як вимкнути
  const [dockHover, setDockHover] = useState(false);
  useEffect(() => {
    setDockHeld(dockHover || !!tool);
  }, [dockHover, tool, setDockHeld]);
  useEffect(() => {
    if (tool) showDock();
  }, [tool, showDock]);

  // Клавіші, поки читаємо, — з налаштувань керування (фізичні клавіші: працюють у будь-якій розкладці; типово Ctrl+F,
  // Ctrl+E, Ctrl+Z, B, L, H U X N P E, ↑ ↓). Набране в полі пошуку чи в картці нотатки сюди не доходить.
  useEffect(() => {
    if (!readingBook) return;
    const onKey = (e: KeyboardEvent) => {
      const controls = getControls();
      const is = (id: ActionId) => isAction(e, id, controls);
      if (is('search')) {
        e.preventDefault();
        showDock();
        openSearch();
        return;
      }
      // Режим нотаток: увімкнути (з останнім інструментом) чи вимкнути. Лише в ньому працюють клавіші інструментів
      // і «скасувати»: випадкова літера під час читання нічого не позначає й не стирає.
      if (is('notes')) {
        e.preventDefault();
        setSelection(null);
        setTool((current) => (current ? null : lastToolRef.current));
        return;
      }
      if (is('undoNote')) {
        if (!toolRef.current) return;
        e.preventDefault();
        undoAnnotation();
        return;
      }
      // Закласти / прибрати закладку
      if (is('bookmark')) {
        e.preventDefault();
        showDock();
        toggleBookmarkHere();
        return;
      }
      // Шухляда «Нотатки в книжці» (лише показує список, тож і без режиму нотаток)
      if (is('notesList')) {
        e.preventDefault();
        toggleNotesPanel();
        return;
      }
      // Інструменти нотаток — лише в режимі нотаток. Вимикає режим його ж клавіша чи Esc (або клік по ввімкненому
      // інструменту в доку).
      const toolOfKey = TOOL_OF_ACTION.find(([id]) => is(id));
      if (toolOfKey && toolRef.current) {
        e.preventDefault();
        setSelection(null);
        setTool(toolOfKey[1]);
        return;
      }
      if (is('dockShow')) {
        e.preventDefault();
        showDock();
      } else if (is('dockHide')) {
        e.preventDefault();
        hideDock();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [readingBook, openSearch, showDock, hideDock, toggleBookmarkHere, undoAnnotation, toggleNotesPanel]);

  // Esc закриває те, що зверху, а не книжку: картку нотатки, далі інструмент нотаток (ним саме працюють),
  // шухляду нотаток, пошук. Ловимо раніше за обробники столу й полиці (фаза захоплення).
  const escapeLayers = useRef({ noteCard: false, notesOpen: false, searchOpen: false, tool: false });
  escapeLayers.current = { noteCard: !!noteCard, notesOpen, searchOpen, tool: !!tool };
  useEffect(() => {
    if (!readingBook) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      const layers = escapeLayers.current;
      if (!layers.noteCard && !layers.notesOpen && !layers.searchOpen && !layers.tool) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (layers.noteCard) closeNoteCard();
      else if (layers.tool) {
        setSelection(null);
        setTool(null);
      } else if (layers.notesOpen) setNotesOpen(false);
      else closeSearch();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [readingBook, closeNoteCard, closeSearch]);

  const shelfTheme = shelfThemeProp ?? loadShelfThemePref();
  const initialRoom = useRef(getShelfTheme(loadShelfThemePref()).room);
  const [editingLabel, setEditingLabel] = useState<ClosetPlaque | null>(null);
  const [labelDraft, setLabelDraft] = useState('');

  useEffect(() => {
    onReadingStateChange?.(!!readingBook);
  }, [readingBook, onReadingStateChange]);

  const handleSpineRatio = useCallback((uuid: string, ratio: number) => {
    setSpineRatios((prev) => {
      if (Math.abs((prev.get(uuid) ?? DEFAULT_SPINE_RATIO) - ratio) < 0.001) return prev;
      const next = new Map(prev);
      next.set(uuid, ratio);
      return next;
    });
  }, []);

  const effectiveSpineRatios = useMemo(() => {
    const map = new Map<string, number>();
    books.forEach((b: any) => {
      if (b.uuid) map.set(b.uuid, b.spineRatio || spineRatios.get(b.uuid) || DEFAULT_SPINE_RATIO);
    });
    return map;
  }, [books, spineRatios]);

  // Затиснення мишею: розтягування шафи (поки тягнуть — малюємо чернетку форми) і перегородки
  const threeHandles = useRef<{ camera: THREE.Camera; dom: HTMLElement } | null>(null);
  const savedLayout = useMemo(() => layoutCloset(books, effectiveSpineRatios, closet), [books, effectiveSpineRatios, closet]);
  const editing = useClosetEditing({
    layout: savedLayout,
    enabled: !!onClosetChange && !loading && !isModalOpen && !readingBook && selectedUuid === null && editingLabel === null,
    onClosetChange,
    threeRef: threeHandles,
    messages: {
      noRoom: t.closet?.holdNoRoom || 'Тут не вистачить місця для перегородки',
      edge: t.closet?.holdEdge || 'Перегородку ставлять між книжками',
      onDivider: t.closet?.holdOnDivider || 'Тут уже є перегородка',
      hintStretchSide: t.closet?.hintStretchSide || 'Утримуйте й тягніть, щоб змінити ширину шафи',
      hintStretchTop: t.closet?.hintStretchTop || 'Утримуйте й тягніть угору чи вниз — полиці додаються або зникають',
      hintRemoveDivider: t.closet?.hintRemoveDivider || 'Утримуйте, щоб прибрати перегородку',
      hintEmptyShelf: t.closet?.hintEmptyShelf || 'Клацніть — додати книжку · утримуйте — поставити перегородку',
    },
  });
  const layout: ClosetLayout = useMemo(
    () => (editing.draft ? layoutCloset(books, effectiveSpineRatios, editing.draft) : savedLayout),
    [editing.draft, books, effectiveSpineRatios, savedLayout]
  );
  const recentUuid = useMemo(() => pickMostRecentRead(books, progressMap), [books, progressMap]);
  const { placements, uploadTargets } = layout;
  // Перший кадр: на книжки, з нахилом на 60% до останньої читаної (від центру книжок — як у колишній
  // шафі, де книжки завжди стояли посередині; на широкій полиці вони можуть стояти біля стінки)
  const openFocus = useMemo(() => {
    const c = savedLayout.content;
    if (!c) return null;
    const cx = (c.minX + c.maxX) / 2;
    const cy = (c.minY + c.maxY) / 2;
    const recent = recentUuid ? savedLayout.placements.find((p) => p.uuid === recentUuid) : undefined;
    if (!recent) return { x: cx, y: cy };
    return { x: cx + (recent.x - cx) * OPEN_FOCUS_BIAS, y: cy + (recent.y - cy) * OPEN_FOCUS_BIAS };
  }, [savedLayout, recentUuid]);

  const caseTop = layout.caseTop;
  const closetCenterX = (layout.outerLeft + layout.outerRight) / 2;
  const dragDist = useRef(0);
  const draggingUuid = useRef<string | null>(null);
  const dragPointerId = useRef<number | null>(null);
  const dragWorldPos = useRef(new THREE.Vector3());
  const dragShift = useRef<{ uuids: Set<string>; amount: number } | null>(null);
  const bookByUuid = useMemo(() => new Map(books.map((b) => [b.uuid, b])), [books]);

  const handleDragEnd = useCallback((bookUuid: string, candidate: ClosetDropTarget | null) => {
    if (!candidate || !onMoveBook) return;
    onMoveBook(bookUuid, { slotId: null, row: candidate.row, col: candidate.sectionId }, candidate.insertIndex);
  }, [onMoveBook]);

  const handleEditLabel = useCallback((plaque: ClosetPlaque) => {
    if (isModalOpen || readingBook) return;
    setLabelDraft(plaque.text);
    setEditingLabel(plaque);
  }, [isModalOpen, readingBook]);

  const handleSaveLabel = useCallback(() => {
    if (!editingLabel || !onClosetChange) return;
    const labels = { ...savedLayout.effective.labels };
    const text = labelDraft.trim();
    if (text) labels[editingLabel.key] = text;
    else delete labels[editingLabel.key];
    onClosetChange({ ...savedLayout.effective, labels }, []);
    setEditingLabel(null);
  }, [editingLabel, onClosetChange, savedLayout, labelDraft]);

  const handleStartRead = useCallback(async (bookUuid: string) => {
    let record = await db.books.where('uuid').equals(bookUuid).first();
    if (!record) {
      record = await db.books.where('id').equals(bookUuid).first();
    }
    if (!record) {
      const numId = Number(bookUuid);
      if (!isNaN(numId)) record = await db.books.get(numId);
    }

    if (!record) {
      onRead(bookUuid);
      return;
    }

    // У таблиці books лежать лише легкі поля; файл і кеш сторінок — у bookData
    record = await loadBookWithData(record);

    // Кеш сторінок беремо лише якщо його розібрано поточною версією розмітки;
    // інакше (і якщо є оригінал EPUB) перерозбираємо книгу автоматично.
    const cacheIsFresh = record.parsedPages?.[0]?.v === LAYOUT_VERSION;
    if (record.parsedPages && record.parsedPages.length > 0 && record.toc && (cacheIsFresh || !record.fileData)) {
      setReadingBook(record);
      setSelectedUuid(null);
      return;
    }

    if (record.fileData) {
      try {
        setParsingProgress(5);
        const onProgress = (pct: number) => setParsingProgress(Math.max(5, pct));
        const { pages, toc, pageCount } = isPdfBuffer(record.fileData)
          ? await (await import('./pdfPages')).parseFullPdf(record.fileData, onProgress)
          : await parseFullEpub(record.fileData, onProgress);

        // put, а не update: update перечитав би весь запис (для PDF — сотні мегабайтів)
        await db.transaction('rw', db.books, db.bookData, async () => {
          await db.bookData.put({ uuid: record!.uuid, fileData: record!.fileData!, parsedPages: pages, toc });
          if (record!.id) await db.books.update(record!.id, { pageCount });
        });

        const updatedRecord = { ...record, parsedPages: pages, toc, pageCount };
        setReadingBook(updatedRecord);
        setSelectedUuid(null);
      } catch (err) {
        console.error('Помилка парсингу книги:', err);
        setReadingBook(record);
        setSelectedUuid(null);
      } finally {
        setParsingProgress(null);
      }
    } else {
      setReadingBook(record);
      setSelectedUuid(null);
    }
  }, [onRead]);

  const handleCloseRead = useCallback(() => {
    setReadingBook(null);
  }, []);

  const handlePageProgress = useCallback(
    (current: number, total: number) => {
      if (readingBook && total > 0) {
        const pct = Math.min(100, Math.max(0, Math.round(((current + 1) / total) * 100)));
        onProgressChange?.(readingBook.uuid, pct);
      }
      readingSpreadRef.current = current;
      setReadingSpread(current);
      // Пошук закрито, а з того розвороту перегорнули — маркери вже не потрібні
      if (!searchOpenRef.current && searchKeptOnRef.current != null && current !== searchKeptOnRef.current) {
        searchKeptOnRef.current = null;
        setSearchHighlights(null);
      }
    },
    [readingBook, onProgressChange]
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (readingBook) handleCloseRead();
        else if (selectedUuid) setSelectedUuid(null);
        else if (editingLabel) setEditingLabel(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [readingBook, selectedUuid, editingLabel, handleCloseRead]);

  const selectedBook = selectedUuid ? bookByUuid.get(selectedUuid) ?? null : null;

  return (
    <div className="closet3d-root">
      <Canvas
        dpr={[1, 2]}
        shadows="soft"
        camera={{ fov: 38, position: [0, 0, 6], near: 0.1, far: 60 }}
        gl={{ antialias: true }}
        onCreated={({ gl }) => {
          gl.toneMapping = THREE.ACESFilmicToneMapping;
          gl.toneMappingExposure = 1.15;
        }}
        onPointerMissed={() => {
          if (!isModalOpen && !readingBook && dragDist.current <= 12 && !editing.isClickBlocked()) setSelectedUuid(null);
        }}
      >
        <color attach="background" args={[initialRoom.current]} />
        <ThemeBackdrop room={getShelfTheme(shelfTheme).room} />
        <ThemeLights themeId={shelfTheme} caseTop={caseTop} centerX={closetCenterX} isReading={!!readingBook} />
        <SelectionLight active={!!selectedUuid} themeId={shelfTheme} />
        <ThreeHandles handles={threeHandles} />

        <Room3D wallpaperId={wallpaper} closet={{ left: layout.outerLeft, right: layout.outerRight, top: layout.caseTop }} />

        <Bookcase
          layout={layout}
          themeId={shelfTheme}
          interactive={!!onClosetChange && !loading && !isModalOpen && !readingBook && selectedUuid === null && editingLabel === null}
          onHoldStart={editing.startHold}
          onHoverKind={editing.onHoverKind}
          stretchEdge={editing.stretchEdge}
        />

        {!readingBook &&
          layout.plaques.map((plaque) => (
            <ShelfPlaque
              key={plaque.key}
              plaque={plaque}
              editable={!!onClosetChange && !isModalOpen && selectedUuid === null && editing.stretchEdge === null}
              onEdit={handleEditLabel}
              isClickBlocked={editing.isClickBlocked}
            />
          ))}

        {placements.map((p) => {
          const book = bookByUuid.get(p.uuid);
          if (!book) return null;
          if (readingBook && readingBook.uuid === book.uuid) return null;

          const progress = translationProgress.get(book.uuid);
          const processingProgress = progress && progress.chaptersTotal > 0 ? progress.chaptersCompleted / progress.chaptersTotal : 0;
          return (
            <BookMesh
              key={p.uuid}
              book={book}
              position={[p.x, p.y, 0]}
              width={p.width}
              row={p.row}
              selected={selectedUuid === p.uuid}
              anySelected={selectedUuid !== null}
              isModalOpen={isModalOpen || !!readingBook}
              onSelect={setSelectedUuid}
              onSpineRatio={handleSpineRatio}
              onArtReady={() => {}}
              processingProgress={processingProgress}
              isRecent={p.uuid === recentUuid}
              themeId={shelfTheme}
              dragDist={dragDist}
              draggable={currentUserId != null && book.user_id === currentUserId && !readingBook}
              layout={layout}
              draggingUuid={draggingUuid}
              dragPointerId={dragPointerId}
              dragWorldPos={dragWorldPos}
              dragShift={dragShift}
              onDragEnd={handleDragEnd}
              onHoldStart={onClosetChange && selectedUuid === null ? editing.startHold : undefined}
              isClickBlocked={editing.isClickBlocked}
              onParcel={onParcel}
              onRegister={registerBookMesh}
              arrivalFrom={arrivals?.has(p.uuid) ? parcelAnchor : undefined}
            />
          );
        })}

        {parcel && !readingBook && (
          <ParcelBox3D
            stage={parcel.stage}
            items={parcel.items}
            getBookMesh={getBookMesh}
            addressee={parcel.addressee}
            texts={parcel.texts}
            anchorRef={parcelAnchor}
            startSize={parcel.boxSize}
            stamps={parcel.stamps}
            labels={parcel.labels}
            stampMode={parcel.stampMode}
            stampCursor={parcelStampCursor}
            stampApi={parcelStampApi}
            roomLights={getShelfTheme(shelfTheme).lights}
            turn={parcel.turn}
            onStageDone={onParcelStageDone}
            onBigger={onParcelBigger}
            columnRef={parcelInsetRef}
            dockRef={dockRef}
          />
        )}

        {onUploadToSlot &&
          uploadTargets.map((target) => (
            <UploadPlaceholder
              key={`upload-${target.row}:${target.sectionId}`}
              target={target}
              hidden={loading || selectedUuid !== null || !!isModalOpen || !!readingBook || editing.stretchEdge !== null}
              themeId={shelfTheme}
              onUpload={onUploadToSlot}
              dragDist={dragDist}
              onHoldStart={onClosetChange ? editing.startHold : undefined}
              onHoverKind={editing.onHoverKind}
              isClickBlocked={editing.isClickBlocked}
            />
          ))}

        <ReadingDesk3D
          active={!!readingBook}
          bookRecord={readingBook}
          onClose={handleCloseRead}
          onPageChange={handlePageProgress}
          turnNextRef={turnNextRef}
          turnPrevRef={turnPrevRef}
          jumpToPageRef={jumpToPageRef}
          themeId={shelfTheme}
          highlights={deskHighlights}
          searchJumpRef={searchJumpRef}
          bookmarks={bookmarks}
          obstacleRef={searchPanelRef}
          tool={tool}
          penColor={toolColors.pen}
          penWidth={PEN_WIDTH}
          ink={inkMap}
          onTextDrag={handleTextDrag}
          onInkStroke={handleInkStroke}
          onErase={handleErase}
          onOpenNote={annotations.some((a) => a.kind === 'note') ? openNote : undefined}
          onNoteAt={annotations.some((a) => a.kind === 'note') ? handleNoteAt : undefined}
          marksLive={!!selection}
        />

        <CameraRig
          focused={selectedUuid !== null}
          isReading={!!readingBook}
          bounds={{ left: savedLayout.outerLeft, right: savedLayout.outerRight, top: savedLayout.caseTop }}
          content={savedLayout.content}
          openFocus={openFocus}
          isModalOpen={isModalOpen}
          frozen={editing.stretchEdge !== null}
          insetRef={parcelInsetRef}
          parcelOpen={!!parcel && !readingBook}
        />
      </Canvas>

      <HoldRing ring={editing.ring} />
      <HoverHint hint={editing.hint} />

      {/* Оверлей парсингу при першому відкритті */}
      {parsingProgress !== null && (
        <div className="closet3d-parsing-overlay">
          <div className="closet3d-spinner" />
          <div className="closet3d-parsing-title">
            {t.reader?.preparingBook || 'Підготовка книги та змісту...'}
          </div>
          <div className="closet3d-parsing-bar-container">
            <div className="closet3d-parsing-bar" style={{ width: `${parsingProgress}%` }} />
          </div>
          <div className="closet3d-parsing-pct">{parsingProgress}%</div>
        </div>
      )}

      {/* Мінімалістична кнопка назад під час читання */}
      {readingBook && (
        <div className="reading-inscene-topbar">
          <button className="reading-back-btn" onClick={handleCloseRead} title={t.reader?.backToShelf || 'До полиці'}>
            ‹
          </button>
        </div>
      )}

      {/* Док читання (свій набір інструментів) і пошук у книжці */}
      {readingBook && parsingProgress === null && (
        <ReadingDock
          onSearch={openSearch}
          bookmarked={!!bookmarkOnSpread(bookmarks, readingSpread)}
          onBookmark={toggleBookmarkHere}
          hidden={!dockVisible}
          onHoldChange={setDockHover}
          timeLeft={timeLeft}
          tool={tool}
          toolColors={toolColors}
          onTool={chooseTool}
          onToolColor={chooseToolColor}
          onNotes={toggleNotesPanel}
          onSettings={onOpenControls}
        />
      )}
      {/* Зникаюча панель не тримає searchPanelRef: за нею стіл уже не відсуває книжку */}
      {readingBook && searchShown.value && (
        <BookSearchPanel
          pages={readingBook.parsedPages ?? []}
          query={searchQuery}
          onQueryChange={setSearchQuery}
          onJump={handleSearchJump}
          onHighlights={setSearchHighlights}
          onClose={closeSearch}
          focusToken={searchFocus}
          panelRef={searchShown.closing ? undefined : searchPanelRef}
          closing={searchShown.closing}
        />
      )}
      {readingBook && notesShown.value && (
        <NotesPanel
          annotations={annotations}
          toc={readingBook.toc}
          quoteOf={quoteOf}
          onJump={jumpToAnnotation}
          onExport={exportNotes}
          onClose={() => setNotesOpen(false)}
          panelRef={notesShown.closing ? undefined : searchPanelRef}
          closing={notesShown.closing}
        />
      )}
      {readingBook && noteCardShown.value && (
        <NoteCard
          key={noteCardShown.value.key}
          quote={noteCardShown.value.quote}
          initial={noteCardShown.value.initial}
          isNew={noteCardShown.value.isNew}
          color={noteCardShown.value.color}
          onSave={saveNote}
          onDelete={noteCardShown.value.isNew ? undefined : deleteNote}
          onClose={closeNoteCard}
          closing={noteCardShown.closing}
        />
      )}

      {/* Картка вибраної книги на полиці */}
      {selectedBook && !isModalOpen && !readingBook && (
        <div className="closet3d-panel" role="dialog" aria-label={selectedBook.title}>
          <button className="closet3d-panel-close" aria-label={t.common?.close || 'Close'} onClick={() => setSelectedUuid(null)}>
            ×
          </button>
          <div className="closet3d-panel-heading">{t.closet?.bookInfo || 'КАРТКА КНИГИ'}</div>
          <div className="closet3d-panel-print">{t.closet?.titleField || 'НАЗВА'}</div>
          <h2>{selectedBook.original_title || selectedBook.title}</h2>
          <div className="closet3d-panel-row">
            <span className="closet3d-panel-print">{t.closet?.authorField || 'АВТОР'}</span>
            <span className="closet3d-panel-entry">{selectedBook.author}</span>
          </div>

          {showProgress &&
            (() => {
              const progress = progressMap.get(selectedBook.uuid);
              const pct = progress?.is_completed ? 100 : progress?.reading_progress || 0;
              return (
                <div className="closet3d-progress">
                  <div className="closet3d-panel-row">
                    <span className="closet3d-panel-print">{t.closet?.progressField || 'ПРОГРЕС'}</span>
                    {progress?.is_completed ? (
                      <span className="closet3d-stamp-done">{t.closet?.completedStamp || 'ПРОЧИТАНО'}</span>
                    ) : (
                      <span className="closet3d-panel-entry closet3d-panel-num">{pct > 0 ? `${pct}%` : (t.shelf?.notStarted || 'Не розпочато')}</span>
                    )}
                  </div>
                  <div className="closet3d-progress-bar">
                    <div style={{ width: `${pct}%` }} />
                  </div>
                </div>
              );
            })()}

          <div className="closet3d-panel-actions">
            <button className="closet3d-read-btn" onClick={() => handleStartRead(selectedBook.uuid)}>
              {t.common?.read || 'Читати'}
            </button>
            {(onEdit || (parcel?.packing && onParcel)) && (
              <div className="closet3d-panel-minor">
                {onEdit && (
                  <button type="button" className="closet3d-edit-btn" onClick={() => onEdit(selectedBook.uuid)}>
                    ✎ {t.common?.edit || 'Редагувати'}
                  </button>
                )}
                {parcel?.packing && onParcel && (
                  <button
                    type="button"
                    className={parcel.items.includes(selectedBook.uuid) ? 'closet3d-edit-btn closet3d-parcel-btn in' : 'closet3d-edit-btn closet3d-parcel-btn'}
                    aria-pressed={parcel.items.includes(selectedBook.uuid)}
                    onClick={() => {
                      const adding = !parcel.items.includes(selectedBook.uuid);
                      onParcel(selectedBook.uuid);
                      // поклали — книжка з рук вертається на полицю, а її копія летить у коробку
                      if (adding) setSelectedUuid(null);
                    }}
                  >
                    {parcel.items.includes(selectedBook.uuid) ? t.parcel.inParcel : t.parcel.addToParcel}
                  </button>
                )}
              </div>
            )}
            {selectedBook.user_id && (
              <button type="button" className="closet3d-remove-btn" onClick={() => onDelete(selectedBook.uuid)}>
                {t.common?.remove || 'Видалити'}
              </button>
            )}
          </div>
          <div className="closet3d-panel-hole" />
        </div>
      )}

      {/* Редактор секцій полиці */}
      {editingLabel && (
        <div className="closet3d-label-slip" role="dialog">
          <div className="closet3d-label-form-no">
            {t.closet?.formLabelNo || 'ПОЛИЦЯ'} <small>· {t.closet?.formLabelKind || 'ПІДПИС'}</small>
          </div>
          <div className="closet3d-label-print">{t.closet?.labelField || 'НАЗВА СЕКЦІЇ'}</div>
          <input
            type="text"
            className="closet3d-label-input"
            value={labelDraft}
            maxLength={40}
            placeholder={t.closet?.labelPlaceholder || 'Введіть назву секції...'}
            autoFocus
            onChange={(e) => setLabelDraft(e.target.value)}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === 'Enter') handleSaveLabel();
              if (e.key === 'Escape') setEditingLabel(null);
            }}
          />
          <div className="closet3d-label-gap" />
          <div className="closet3d-label-editor-actions">
            <button className="closet3d-label-save-btn" onClick={handleSaveLabel}>
              {t.common?.save || 'Зберегти'}
            </button>
            <button className="closet3d-label-cancel-btn" onClick={() => setEditingLabel(null)}>
              {t.common?.cancel || 'Скасувати'}
            </button>
          </div>
          <div className="closet3d-label-hole" />
        </div>
      )}
    </div>
  );
};

export default BookShelf3D;