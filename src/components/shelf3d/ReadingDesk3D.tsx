import React, { useMemo, useRef, useState, useEffect, useCallback } from 'react';
import * as THREE from 'three';
import { useFrame, useThree } from '@react-three/fiber';
import { BookRecord } from '../../db';
import { useI18n } from '../../i18n';
import { makeNeutralWoodCanvas, softenCanvas } from './woodTexture';
import { getShelfTheme, loadShelfThemePref } from './shelfThemes';
import { makeBoxWorldUV } from './boxUV';
import { coverRect, deskTopY } from './readingCover';
import { CONTACT_SHADOW_OPACITY, getContactShadowTexture } from './contactShadow';
import { PageCurlShader } from './PageCurlShader';
import { CURL_R0, SETTLE_TO, animatedCorner, curlRadiusAt, lerp, restReach, settleAt } from './pageFlipSettle';
import type { PageHighlight } from './bookSearch';
import type { Bookmark } from './bookmarks';
import { BookmarkTabs3D } from './BookmarkTabs3D';
import { assignTexture } from './canvasTexture';
import { approach, lookOffset } from './lookAround';
import { ZOOM_EASE, wheelZoomTarget } from './wheelZoom';
import { getControls, isAction, releasesBinding } from '../../controls/controls';
import { screenRect } from '../../uiScale';
import type { AnnotationTool, PageInk, TextPos } from './annotations';
import {
  MARK_FADE_S,
  fadeOpacity,
  hasSearchMarks,
  spreadTransition,
  withoutSearchMarks,
  type ShownSpread,
  type SpreadTransition,
} from './pageFade';
import {
  useBookPages,
  pageNoteAt,
  pageTextPosAt,
  getRenderedPageCanvas,
  getRenderedTocCanvas,
  getTocPageInfo,
  getTotalTocPages,
  PAGE_FRAME,
  TOC_LAYOUT,
} from './useBookPages';

const NO_BOOKMARKS: Bookmark[] = [];

export interface ReadingDesk3DProps {
  active: boolean;
  bookRecord: BookRecord | null;
  onClose: () => void;
  onPageChange?: (current: number, total: number) => void;
  turnNextRef?: React.MutableRefObject<(() => void) | null>;
  turnPrevRef?: React.MutableRefObject<(() => void) | null>;
  jumpToPageRef?: React.MutableRefObject<((pageNumber: number) => void) | null>;
  toggleTocRef?: React.MutableRefObject<(() => void) | null>;
  /** Тема полиці: стіл читання має відповідати їй (за замовчуванням — збережена) */
  themeId?: string;
  /** Знайдене пошуком: індекс сторінки → маркери на ній */
  highlights?: Map<number, PageHighlight[]> | null;
  /** Перехід до збігу пошуку: місце читання запам'ятовується, і стрічка «ЗМІСТ» стає «↩ НАЗАД» */
  searchJumpRef?: React.MutableRefObject<((pageIndex: number) => void) | null>;
  /** Панель ліворуч поверх сцени (пошук): книжка плавно відсувається праворуч, щоб панель її не закривала */
  obstacleRef?: React.RefObject<HTMLElement | null>;
  /** Закладки-язички на зрізі книжки */
  bookmarks?: Bookmark[];
  /** Інструмент нотаток: поки він увімкнений, перетягування по сторінці не гортає її, а позначає */
  tool?: AnnotationTool | null;
  /** Колір ручки (живий штрих, поки ведуть) і її товщина в логічних пікселях сторінки */
  penColor?: string;
  penWidth?: number;
  /** Штрихи ручки: індекс сторінки → штрихи на ній */
  ink?: Map<number, PageInk[]> | null;
  /** Маркер / підкреслення / закреслення: тягнуть від anchor до focus; done — відпустили */
  onTextDrag?: (anchor: TextPos, focus: TextPos, done: boolean) => void;
  /** Ручка: готовий штрих на сторінці (точки в частках сторінки) */
  onInkStroke?: (page: number, points: number[]) => void;
  /**
   * Гумка: точка на сторінці (частки) і текст під нею, якщо є; stroke — номер проходу гумки (від натиску до
   * відпускання); noteId — нотатка на полях під гумкою
   */
  onErase?: (page: number, pos: TextPos | null, x: number, y: number, stroke: number, noteId: string | null) => void;
  /** Клік по нотатці на полях (інструмент вимкнений) — відкрити її */
  onOpenNote?: (id: string) => void;
  /** Клік по тексту без інструмента: true — там була нотатка й її відкрито (сторінку тоді не гортаємо) */
  onNoteAt?: (pos: TextPos) => boolean;
  /** Виділення саме тягнуть мишею: зміни позначок без плавного переходу, щоб не відставали від курсора */
  marksLive?: boolean;
}

const TOOL_CURSOR: Record<AnnotationTool, string> = {
  highlight: 'text',
  underline: 'text',
  strike: 'text',
  note: 'text',
  pen: 'crosshair',
  eraser: 'cell',
};

/** Стрічка завширшки width крізь точки (локальні координати книжки) — живий штрих ручки */
function strokeRibbon(geo: THREE.BufferGeometry, pts: number[], halfWidth: number, z: number) {
  const n = pts.length / 2;
  const pos = new Float32Array(Math.max(n, 2) * 2 * 3);
  const index: number[] = [];
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, i - 1);
    const b = Math.min(n - 1, i + 1);
    let dx = pts[b * 2] - pts[a * 2];
    let dy = pts[b * 2 + 1] - pts[a * 2 + 1];
    const len = Math.hypot(dx, dy) || 1;
    dx /= len;
    dy /= len;
    const nx = -dy * halfWidth;
    const ny = dx * halfWidth;
    pos.set([pts[i * 2] + nx, pts[i * 2 + 1] + ny, z, pts[i * 2] - nx, pts[i * 2 + 1] - ny, z], i * 6);
    if (i < n - 1) index.push(2 * i, 2 * i + 1, 2 * i + 2, 2 * i + 1, 2 * i + 3, 2 * i + 2);
  }
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setIndex(index);
  geo.computeBoundingSphere();
}

// Ширина сторінки виводиться зі співвідношення полотна (PAGE_FRAME), щоб текст ніколи не розтягувався.
const PAGE_HEIGHT = 1.75;
const PAGE_WIDTH = PAGE_HEIGHT * (PAGE_FRAME.canvasWidth / PAGE_FRAME.canvasHeight);
/** Нахил розкритої книги до камери (радіани). Більший нахил краще показує торець блоку сторінок. */
const BOOK_TILT = -0.4;
/** Скільки триває переворот підпису стрічки «ЗМІСТ» ↔ «↩ НАЗАД» (с) */
const RIBBON_FLIP_S = 0.3;
/** Висота поверхні столу (світ): нижній край палітурки найтовстішого боку (≈ −2.33) ледь торкається столу */
const DESK_TOP_Y = -2.34;
/** Висота розкритої книги у спокої (світ) */
const BOOK_REST_Y = -1.45;
/**
 * Зсув столу відносно книги: книжка лежить на столі, тож стіл їде разом з нею з цим сталим зсувом. Якщо стіл і книжка
 * рухаються незалежно (кожен до своєї висоти), під час відкривання поверхня столу на частку секунди обрізає нижній край
 * товстої палітурки: її облямівка тоншає, а біля корінця виникає сходинка.
 */
const DESK_OFFSET_Y = DESK_TOP_Y - BOOK_REST_Y;
/** Наскільки нижній край найтовстішої палітурки може зайти під поверхню столу (у спокої він «ледь торкається» столу) */
const DESK_TOUCH = 0.003;

const coverCornerScratch = new THREE.Vector3();
/** Найнижча точка палітурки (коробка 1×1×0.02, масштабована за кадром) у світових координатах */
function coverLowestY(mesh: THREE.Mesh): number {
  mesh.updateMatrixWorld(true);
  let minY = Infinity;
  for (const sx of [-0.5, 0.5]) {
    for (const sy of [-0.5, 0.5]) {
      for (const sz of [-0.01, 0.01]) {
        coverCornerScratch.set(sx, sy, sz).applyMatrix4(mesh.matrixWorld);
        if (coverCornerScratch.y < minY) minY = coverCornerScratch.y;
      }
    }
  }
  return minY;
}
const MIN_BLOCK_THICKNESS = 0.012;
const MAX_BLOCK_THICKNESS = 0.1;
/** Видиме поле палітурки навколо сторінок (у площині сторінок) */
const COVER_RIM = 0.022;

function easeOutCubic(t: number): number {
  return 1 - Math.pow(1 - t, 3);
}

/** Підставляє полотно в текстуру лише якщо воно інше: повторне підвантаження великого полотна коштує десятки мілісекунд */
function makeRibbonCanvas(text: string, isBackMode: boolean): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 72;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = isBackMode ? '#5e1b10' : '#8c3222';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  ctx.fillStyle = 'rgba(255, 255, 255, 0.16)';
  ctx.fillRect(0, 0, canvas.width, 3);
  ctx.fillStyle = 'rgba(0, 0, 0, 0.35)';
  ctx.fillRect(0, canvas.height - 3, canvas.width, 3);

  ctx.font = '700 22px "Cinzel", Georgia, serif';
  ctx.fillStyle = '#fcefdc';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, canvas.width / 2, canvas.height / 2);

  return canvas;
}

export const ReadingDesk3D: React.FC<ReadingDesk3DProps> = ({
  active,
  bookRecord,
  onClose,
  onPageChange,
  turnNextRef,
  turnPrevRef,
  jumpToPageRef,
  toggleTocRef,
  themeId,
  highlights,
  searchJumpRef,
  obstacleRef,
  bookmarks,
  tool,
  penColor = '#2a5db0',
  penWidth = 3,
  ink,
  onTextDrag,
  onInkStroke,
  onErase,
  onOpenNote,
  onNoteAt,
  marksLive,
}) => {
  const { t } = useI18n();
  const desk = getShelfTheme(themeId ?? loadShelfThemePref()).desk;
  // Палітурка перераховується щокадру за положенням камери (див. readingCover.ts), тому тримаємо меші в ref-ах
  const leftCoverRef = useRef<THREE.Mesh>(null);
  const rightCoverRef = useRef<THREE.Mesh>(null);
  const blocksRef = useRef({ left: MIN_BLOCK_THICKNESS, right: MAX_BLOCK_THICKNESS });
  const coverCamLocal = useMemo(() => new THREE.Vector3(), []);
  const { camera, gl } = useThree();
  const threeContext = useThree() as any;
  const controls = threeContext.controls;

  const { pages, currentPage, setCurrentPage, totalEstimatedPages, debouncedSaveProgress, toc, jumpToTocItem } =
    useBookPages(bookRecord, active, onPageChange);

  const pagesRef = useRef(pages);
  pagesRef.current = pages;

  const currentPageRef = useRef(currentPage);
  currentPageRef.current = currentPage;

  const totalPagesRef = useRef(totalEstimatedPages);
  totalPagesRef.current = totalEstimatedPages;

  const [ribbonHovered, setRibbonHovered] = useState(false);
  const [leafDirection, setLeafDirection] = useState<'next' | 'prev'>('next');
  const [isViewingToc, setIsViewingToc] = useState(false);
  const isViewingTocRef = useRef(isViewingToc);
  isViewingTocRef.current = isViewingToc;

  const [tocSpread, setTocSpread] = useState(0);
  const tocSpreadRef = useRef(tocSpread);
  tocSpreadRef.current = tocSpread;

  const [hoveredTocRow, setHoveredTocRow] = useState<{ pageNum: number; rowIndex: number } | null>(null);

  const savedReadingPageRef = useRef<number | null>(null);
  /** Текстуру сторінки під аркушем уже замінено (див. swapCoveredPage): в останньому кадрі лишається сховати аркуш */
  const earlySwapRef = useRef(false);

  const deskRef = useRef<THREE.Group>(null);
  const bookGroupRef = useRef<THREE.Group>(null);
  const leafMeshRef = useRef<THREE.Mesh>(null);
  const ribbonMeshRef = useRef<THREE.Mesh>(null);

  const zoomFactorRef = useRef(0.0);
  /** Куди наближає коліщатко; кадр плавно підтягує zoomFactorRef до цілі (wheelZoom.ts) */
  const zoomTargetRef = useRef(0.0);
  /**
   * Огляд книжки (lookAround.ts): held — тримають клавішу огляду (режим «утримувати»), toggled — увімкнено клавішею
   * в режимі «перемикати» чи кліком колесом; x, y — куди зараз дивиться камера (згладжений вказівник, −1…1)
   */
  const lookRef = useRef({ held: false, toggled: false, x: 0, y: 0 });

  // Сторінка, з якої пішли до збігу пошуку: поки вона є, стрічка веде назад до неї
  const [returnTo, setReturnTo] = useState<number | null>(null);
  const returnToRef = useRef(returnTo);
  returnToRef.current = returnTo;
  useEffect(() => {
    setReturnTo(null);
  }, [bookRecord?.id, active]);

  /** Поточний зсув картинки праворуч (CSS px), поки відкрита панель пошуку */
  const viewShiftRef = useRef(0);
  const shiftProbe = useMemo(() => new THREE.Vector3(), []);

  const highlightsRef = useRef(highlights ?? null);
  highlightsRef.current = highlights ?? null;
  const marksOn = (pageIndex: number) => highlightsRef.current?.get(pageIndex);
  const inkRef = useRef(ink ?? null);
  inkRef.current = ink ?? null;
  const inkOn = (pageIndex: number) => inkRef.current?.get(pageIndex);

  // Інструменти нотаток: останні значення — в ref-ах, бо обробники вікна живуть довше за рендер
  const toolRef = useRef<AnnotationTool | null>(tool ?? null);
  toolRef.current = tool ?? null;
  const toolHandlersRef = useRef({ onTextDrag, onInkStroke, onErase, onOpenNote, onNoteAt });
  toolHandlersRef.current = { onTextDrag, onInkStroke, onErase, onOpenNote, onNoteAt };
  type ToolDrag =
    | { kind: 'text'; anchor: TextPos; focus: TextPos; last: string }
    | { kind: 'pen'; page: number; isLeft: boolean; points: number[] }
    | { kind: 'eraser'; stroke: number };
  const toolDragRef = useRef<ToolDrag | null>(null);
  const eraseStrokeRef = useRef(0);
  const strokeMeshRef = useRef<THREE.Mesh>(null);
  const strokeGeo = useMemo(() => new THREE.BufferGeometry(), []);
  useEffect(() => () => strokeGeo.dispose(), [strokeGeo]);
  const strokeMat = useMemo(
    () => new THREE.MeshBasicMaterial({ color: penColor, side: THREE.DoubleSide, toneMapped: false }),
    [penColor]
  );
  useEffect(() => () => strokeMat.dispose(), [strokeMat]);
  const strokeHideTimer = useRef<number | undefined>(undefined);

  const ribbonBack = isViewingToc || returnTo != null;
  const ribbonLabel = ribbonBack
    ? (t.reader?.backBookmark || '↩ НАЗАД')
    : (t.reader?.tocBookmark || 'ЗМІСТ');

  const ribbonTexture = useMemo(() => {
    const canvas = makeRibbonCanvas(ribbonLabel, ribbonBack);
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }, [ribbonLabel, ribbonBack]);

  // Підпис стрічки («ЗМІСТ» ↔ «↩ НАЗАД») міняється переворотом: стрічка стискається ребром до нас, підпис
  // міняється, і вона розгортається з новим
  const [shownRibbonTex, setShownRibbonTex] = useState(ribbonTexture);
  const ribbonTexRef = useRef(ribbonTexture);
  ribbonTexRef.current = ribbonTexture;
  const ribbonFlip = useRef<{ t: number; swapped: boolean } | null>(null);
  useEffect(() => {
    if (ribbonTexture === shownRibbonTex) return;
    const f = ribbonFlip.current;
    // ще не перевернулась — новий підпис підхопить на півдорозі; уже розгортається — згортається назад з тієї ж
    // ширини (|cos| симетричний), без стрибка
    if (!f) ribbonFlip.current = { t: 0, swapped: false };
    else if (f.swapped) ribbonFlip.current = { t: 1 - f.t, swapped: false };
  }, [ribbonTexture, shownRibbonTex]);
  useEffect(() => () => shownRibbonTex.dispose(), [shownRibbonTex]);
  useFrame((_, delta) => {
    const f = ribbonFlip.current;
    if (!f) return;
    const mesh = ribbonMeshRef.current;
    if (!mesh) {
      ribbonFlip.current = null;
      setShownRibbonTex(ribbonTexRef.current);
      return;
    }
    f.t = Math.min(1, f.t + Math.min(delta, 0.1) / RIBBON_FLIP_S);
    if (!f.swapped && f.t >= 0.5) {
      f.swapped = true;
      setShownRibbonTex(ribbonTexRef.current);
    }
    mesh.scale.y = Math.max(0.04, Math.abs(Math.cos(f.t * Math.PI)));
    if (f.t >= 1) {
      ribbonFlip.current = null;
      mesh.scale.y = 1;
    }
  });

  useEffect(() => {
    if (!controls) return;
    const previousState = controls.enabled;
    if (active) controls.enabled = false;
    return () => {
      controls.enabled = previousState;
    };
  }, [active, controls]);

  useEffect(() => {
    // Коліщатко лише рухає ціль, пропорційно прокрутці; камера пливе до неї в кадрі (див. useFrame нижче)
    const onWheel = (e: WheelEvent) => {
      if (!active) return;
      e.preventDefault();
      zoomTargetRef.current = wheelZoomTarget(zoomTargetRef.current, e.deltaY, e.deltaMode);
    };

    const dom = gl.domElement;
    dom.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      dom.removeEventListener('wheel', onWheel);
    };
  }, [active, gl]);

  // Огляд (клавіша й режим — у налаштуваннях керування; типово тримають Shift): поки тримають клавішу — чи після її
  // натискання в режимі «перемикати», чи після кліку колесом (ще клік, ще раз клавіша чи Esc — вимкнути) — камера йде
  // за мишею. Клік колесом не гортає сторінку й не вмикає автопрокрутку Chromium; курсор-хрестик показує, що камера
  // зараз іде за мишею.
  useEffect(() => {
    if (!active) return;
    const dom = gl.domElement;
    const look = lookRef.current;
    const sync = () => {
      dom.style.cursor = look.held || look.toggled ? 'all-scroll' : '';
    };
    const onKeyDown = (e: KeyboardEvent) => {
      const controls = getControls();
      if (!isAction(e, 'lookAround', controls)) return;
      if (controls.lookMode === 'toggle') {
        if (e.repeat) return;
        look.toggled = !look.toggled;
      } else {
        if (look.held) return;
        look.held = true;
      }
      sync();
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (!look.held) return;
      if (!getControls().bindings.lookAround.some((b) => releasesBinding(e, b))) return;
      look.held = false;
      sync();
    };
    // Клавішу відпустили в іншому вікні — keyup сюди не дійде
    const onBlur = () => {
      look.held = false;
      sync();
    };
    const onMouseDown = (e: MouseEvent) => {
      if (e.button !== 1) return;
      e.preventDefault();
      if (!getControls().lookWheel) return;
      look.toggled = !look.toggled;
      sync();
    };
    const onAuxClick = (e: MouseEvent) => {
      if (e.button === 1) e.preventDefault();
    };
    // Esc спершу вимикає ввімкнений колесом огляд, а книжку закриває наступний Esc. Ловимо у фазі захоплення й
    // зупиняємо: книжку закривають і стіл, і полиця (обидва слухають Esc на window).
    const onEscape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || !look.toggled) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      look.toggled = false;
      sync();
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    window.addEventListener('keydown', onEscape, true);
    dom.addEventListener('mousedown', onMouseDown);
    dom.addEventListener('auxclick', onAuxClick);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('keydown', onEscape, true);
      dom.removeEventListener('mousedown', onMouseDown);
      dom.removeEventListener('auxclick', onAuxClick);
      look.held = false;
      look.toggled = false;
      dom.style.cursor = '';
    };
  }, [active, gl]);

  const pageWidth = PAGE_WIDTH;
  const pageHeight = PAGE_HEIGHT;
  const leafWidth = pageWidth;
  const leafHeight = pageHeight;

  const animRef = useRef({
    flipping: false,
    isDragging: false,
    elapsed: 0,
    duration: 0.38,
    startProgress: 0,
    targetProgress: 1.0,
    progress: 0,
    direction: 'next' as 'next' | 'prev',
    fromPage: 0,
    cx: leafWidth,
    cy: -leafHeight * 0.5,
    px: leafWidth,
    py: -leafHeight * 0.5,
    /** Радіус скрутку біля згину: наприкінці руху зменшується (див. pageFlipSettle) */
    roll: CURL_R0,
  });

  const dragTrackingRef = useRef({
    active: false,
    direction: 'next' as 'next' | 'prev',
    fromPage: 0,
    cornerY: -leafHeight * 0.5,
    clickX: 0,
    clickY: 0,
    isToc: false,
  });

  const leftTexture = useMemo(() => new THREE.CanvasTexture(document.createElement('canvas')), []);
  const rightTexture = useMemo(() => new THREE.CanvasTexture(document.createElement('canvas')), []);
  const leafFrontTexture = useMemo(() => new THREE.CanvasTexture(document.createElement('canvas')), []);
  const leafBackTexture = useMemo(() => new THREE.CanvasTexture(document.createElement('canvas')), []);
  // Попередня версія сторінки, що тане над новою (див. pageFade.ts)
  const leftFadeTexture = useMemo(() => new THREE.CanvasTexture(document.createElement('canvas')), []);
  const rightFadeTexture = useMemo(() => new THREE.CanvasTexture(document.createElement('canvas')), []);
  const leftFadeRef = useRef<THREE.Mesh>(null);
  const rightFadeRef = useRef<THREE.Mesh>(null);
  const fadeState = useRef({ left: { t: 1, active: false }, right: { t: 1, active: false } });
  /** Що зараз показано на нерухомому розвороті — від цього залежить, чи плавно переходити до нового */
  const shownSpreadRef = useRef<ShownSpread | null>(null);
  const marksLiveRef = useRef(!!marksLive);
  marksLiveRef.current = !!marksLive;

  /** Стара версія сторінки ляже поверх нової й розтане; keepRunning — якщо вже тане старіша, нехай тане далі */
  const startFade = useCallback(
    (side: 'left' | 'right', from: HTMLCanvasElement, keepRunning: boolean) => {
      const f = fadeState.current[side];
      if (keepRunning && f.active) return;
      assignTexture(side === 'left' ? leftFadeTexture : rightFadeTexture, from);
      f.t = 0;
      f.active = true;
      const mesh = (side === 'left' ? leftFadeRef : rightFadeRef).current;
      if (mesh) {
        mesh.visible = true;
        (mesh.material as THREE.MeshBasicMaterial).opacity = 1;
      }
    },
    [leftFadeTexture, rightFadeTexture]
  );

  const stopFades = useCallback(() => {
    for (const side of ['left', 'right'] as const) {
      fadeState.current[side].active = false;
      const mesh = (side === 'left' ? leftFadeRef : rightFadeRef).current;
      if (mesh) mesh.visible = false;
    }
  }, []);

  useFrame((_, delta) => {
    for (const side of ['left', 'right'] as const) {
      const f = fadeState.current[side];
      if (!f.active) continue;
      const mesh = (side === 'left' ? leftFadeRef : rightFadeRef).current;
      // перегортають — переходи вже ні до чого
      if (animRef.current.flipping) {
        f.active = false;
        if (mesh) mesh.visible = false;
        continue;
      }
      f.t = Math.min(1, f.t + Math.min(delta, 0.1) / MARK_FADE_S);
      if (mesh) (mesh.material as THREE.MeshBasicMaterial).opacity = fadeOpacity(f.t);
      if (f.t >= 1) {
        f.active = false;
        if (mesh) mesh.visible = false;
      }
    }
  });

  useEffect(() => {
    const maxAniso = gl.capabilities.getMaxAnisotropy();
    [leftTexture, rightTexture, leafFrontTexture, leafBackTexture, leftFadeTexture, rightFadeTexture].forEach((tex) => {
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.wrapS = THREE.ClampToEdgeWrapping;
      tex.wrapT = THREE.ClampToEdgeWrapping;
      // Полотно більше за сторінку на екрані (суперсемплінг), а сама сторінка нахилена перспективою:
      // трилінійна фільтрація + анізотропія дають чіткий текст замість «драбинок».
      tex.anisotropy = maxAniso;
      tex.generateMipmaps = true;
      tex.minFilter = THREE.LinearMipmapLinearFilter;
      tex.magFilter = THREE.LinearFilter;
    });
    return () => {
      leftTexture.dispose();
      rightTexture.dispose();
      leafFrontTexture.dispose();
      leafBackTexture.dispose();
      leftFadeTexture.dispose();
      rightFadeTexture.dispose();
    };
  }, [leftTexture, rightTexture, leafFrontTexture, leafBackTexture, leftFadeTexture, rightFadeTexture, gl]);

  const updateStaticSpread = useCallback(
    (spreadLeft: number, isTocMode = isViewingTocRef.current, hoveredRow = hoveredTocRow, transition: SpreadTransition = 'none') => {
      if (isTocMode) {
        stopFades();
        shownSpreadRef.current = { book: bookRecord?.uuid, spread: spreadLeft, toc: true };
        const leftPageNum = spreadLeft + 1;
        const rightPageNum = spreadLeft + 2;

        const leftHoverIndex = hoveredRow?.pageNum === leftPageNum ? hoveredRow.rowIndex : null;
        const rightHoverIndex = hoveredRow?.pageNum === rightPageNum ? hoveredRow.rowIndex : null;

        const lCanvas = getRenderedTocCanvas(toc, leftPageNum, true, t.reader?.contents || 'Зміст книги', leftHoverIndex);
        assignTexture(leftTexture, lCanvas);

        const rCanvas = getRenderedTocCanvas(toc, rightPageNum, false, t.reader?.contents || 'Зміст книги', rightHoverIndex);
        assignTexture(rightTexture, rCanvas);
      } else {
        const currentPages = pagesRef.current;
        const total = totalPagesRef.current;

        const onImgReady = () => {
          if (currentPageRef.current === spreadLeft && !isViewingTocRef.current && !animRef.current.flipping) {
            const currentTotal = totalPagesRef.current;
            const curPages = pagesRef.current;
            const title = bookRecord?.title || '';
            assignTexture(leftTexture, getRenderedPageCanvas(curPages[spreadLeft], spreadLeft + 1, title, true, currentTotal, undefined, marksOn(spreadLeft), inkOn(spreadLeft)));
            assignTexture(rightTexture, getRenderedPageCanvas(curPages[spreadLeft + 1], spreadLeft + 2, title, false, currentTotal, undefined, marksOn(spreadLeft + 1), inkOn(spreadLeft + 1)));
          }
        };

        const title = bookRecord?.title || '';
        const lCanvas = getRenderedPageCanvas(currentPages[spreadLeft], spreadLeft + 1, title, true, total, onImgReady, marksOn(spreadLeft), inkOn(spreadLeft));
        const rCanvas = getRenderedPageCanvas(currentPages[spreadLeft + 1], spreadLeft + 2, title, false, total, onImgReady, marksOn(spreadLeft + 1), inkOn(spreadLeft + 1));

        if (transition === 'none') stopFades();
        else {
          const sides = [
            { side: 'left' as const, tex: leftTexture, canvas: lCanvas, index: spreadLeft, isLeft: true },
            { side: 'right' as const, tex: rightTexture, canvas: rCanvas, index: spreadLeft + 1, isLeft: false },
          ];
          for (const s of sides) {
            if (transition === 'crossfade') {
              // лише сторінка на сторінку того самого розміру (не порожнє початкове полотно, не інший масштаб)
              const old = s.tex.image as HTMLCanvasElement | undefined;
              if (old && old !== s.canvas && old.width === s.canvas.width && old.height === s.canvas.height) {
                startFade(s.side, old, true);
              }
            } else if (hasSearchMarks(marksOn(s.index))) {
              // перескочили сюди: знайдене пошуком проступає маркером — тане версія без нього
              const plain = getRenderedPageCanvas(
                currentPages[s.index],
                s.index + 1,
                title,
                s.isLeft,
                total,
                undefined,
                withoutSearchMarks(marksOn(s.index)),
                inkOn(s.index)
              );
              startFade(s.side, plain, false);
            }
          }
        }
        assignTexture(leftTexture, lCanvas);
        assignTexture(rightTexture, rCanvas);
        shownSpreadRef.current = { book: bookRecord?.uuid, spread: spreadLeft, toc: false };
      }
    },
    [toc, bookRecord?.title, bookRecord?.uuid, leftTexture, rightTexture, t.reader?.contents, hoveredTocRow, startFade, stopFades]
  );

  useEffect(() => {
    if (!animRef.current.flipping) {
      if (isViewingToc) {
        updateStaticSpread(tocSpread, true, hoveredTocRow);
      } else {
        const transition = spreadTransition(
          shownSpreadRef.current,
          { book: bookRecord?.uuid, spread: currentPage, toc: false },
          marksLiveRef.current
        );
        updateStaticSpread(currentPage, false, null, transition);
      }
    }
  }, [currentPage, tocSpread, isViewingToc, updateStaticSpread, pages, totalEstimatedPages, toc, hoveredTocRow, highlights, ink, bookRecord?.uuid]);

  // Готовий штрих уже на папері: живий ховаємо, коли той проступить (перехід сторінки), — без проміжку між ними
  useEffect(() => {
    if (toolDragRef.current?.kind === 'pen') return;
    window.clearTimeout(strokeHideTimer.current);
    strokeHideTimer.current = window.setTimeout(() => {
      if (strokeMeshRef.current) strokeMeshRef.current.visible = false;
    }, MARK_FADE_S * 1000 + 60);
  }, [ink]);

  // Інструмент вимкнули — звичайний курсор
  useEffect(() => {
    if (!tool) document.body.style.cursor = '';
  }, [tool]);

  useEffect(() => {
    return () => {
      document.body.style.cursor = '';
    };
  }, [isViewingToc]);

  const handleToggleTocBookmark = useCallback(() => {
    if (animRef.current.flipping) return;

    // Після переходу до збігу пошуку стрічка повертає туди, де читали
    if (!isViewingToc && returnTo != null) {
      setReturnTo(null);
      setCurrentPage(returnTo);
      debouncedSaveProgress(returnTo, totalEstimatedPages);
      return;
    }

    if (!isViewingToc) {
      savedReadingPageRef.current = currentPage;
      setTocSpread(0);
      setHoveredTocRow(null);
      setIsViewingToc(true);
    } else {
      document.body.style.cursor = '';
      setHoveredTocRow(null);
      setIsViewingToc(false);
      setTocSpread(0);
      const target = savedReadingPageRef.current != null ? savedReadingPageRef.current : currentPage;
      setCurrentPage(target);
      savedReadingPageRef.current = null;
    }
  }, [isViewingToc, currentPage, returnTo, debouncedSaveProgress, totalEstimatedPages, setCurrentPage]);

  if (toggleTocRef) {
    toggleTocRef.current = handleToggleTocBookmark;
  }

  const curlGeomNext = useMemo(() => {
    const g = new THREE.PlaneGeometry(leafWidth, leafHeight, 80, 60);
    g.translate(leafWidth / 2, 0, 0);
    return g;
  }, [leafWidth, leafHeight]);

  const curlGeomPrev = useMemo(() => {
    const g = new THREE.PlaneGeometry(leafWidth, leafHeight, 80, 60);
    g.translate(-leafWidth / 2, 0, 0);
    return g;
  }, [leafWidth, leafHeight]);

  useEffect(() => {
    return () => {
      curlGeomNext.dispose();
      curlGeomPrev.dispose();
    };
  }, [curlGeomNext, curlGeomPrev]);

  const curlMaterial = useMemo(() => {
    const uniforms = {
      uMapFront: { value: leafFrontTexture },
      uMapBack: { value: leafBackTexture },
      uC: { value: new THREE.Vector2(leafWidth, -leafHeight * 0.5) },
      uP: { value: new THREE.Vector2(leafWidth, -leafHeight * 0.5) },
      uPageHeight: { value: leafHeight },
      uR0: { value: 0.03 },
      uConeK: { value: 0.015 },
    };

    const mat = new THREE.MeshBasicMaterial({
      map: leafFrontTexture,
      side: THREE.DoubleSide,
      depthTest: true,
      depthWrite: true,
      // Аркуш, що вже ліг на сторінку, збігається з нею до пікселя, тож він лише «виграє» глибину: без піднесення над
      // сторінкою (воно давало б паралакс і мерехтіння країв у момент, коли аркуш заміняється статичною сторінкою)
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });

    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uMapFront = uniforms.uMapFront;
      shader.uniforms.uMapBack = uniforms.uMapBack;
      shader.uniforms.uC = uniforms.uC;
      shader.uniforms.uP = uniforms.uP;
      shader.uniforms.uPageHeight = uniforms.uPageHeight;
      shader.uniforms.uR0 = uniforms.uR0;
      shader.uniforms.uConeK = uniforms.uConeK;

      // Константи загину аркуша по нижньому краю книжки на стіл (див. drapeOverDeskEdge у PageCurlShader.ts)
      const deskDefines =
        `#define DESK_EDGE_Y ${(-leafHeight * 0.5).toFixed(4)}\n` +
        `#define DESK_TURN ${(Math.PI / 2 + BOOK_TILT).toFixed(4)}\n` +
        '#define DESK_DRAPE_R 0.1000\n';
      shader.vertexShader = deskDefines + PageCurlShader.vertexShaderChunk + '\n' + shader.vertexShader;
      shader.vertexShader = shader.vertexShader.replace(
        '#include <begin_vertex>',
        `
        #include <begin_vertex>
        vec3 dummyNorm = vec3(0.0, 0.0, 1.0);
        transformed = applyBisectorPageCurl(transformed, dummyNorm, uv);
        transformed = drapeOverDeskEdge(transformed);
        `
      );

      shader.fragmentShader = PageCurlShader.fragmentShaderChunk + '\n' + shader.fragmentShader;
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <map_fragment>',
        `
        vec4 sampledColor = sampleTwoSidedPage(vCurlUv);
        diffuseColor *= sampledColor;
        `
      );
    };

    (mat as any).customUniforms = uniforms;
    return mat;
  }, [leafFrontTexture, leafBackTexture, leafWidth, leafHeight]);

  const prepareFlipLeaf = useCallback(
    (direction: 'next' | 'prev', cornerY: number, startFrom: number) => {
      setLeafDirection(direction);
      // Геометрію листка міняємо одразу, а не лише через стан: React оновлює її на кадр пізніше, а цей перший кадр листок
      // уже видимий, і при зміні напрямку (вперед після «назад» чи навпаки) його було б намальовано з геометрією
      // протилежного боку — на мить (а разом із затримкою на підвантаження текстур — на десятки мілісекунд) видно
      // «вже перегорнуту» сторінку з іншого боку.
      if (leafMeshRef.current) leafMeshRef.current.geometry = direction === 'next' ? curlGeomNext : curlGeomPrev;
      earlySwapRef.current = false;
      const startCornerX = direction === 'next' ? leafWidth : -leafWidth;
      const customUniforms = (curlMaterial as any).customUniforms;

      if (customUniforms) {
        customUniforms.uC.value.set(startCornerX, cornerY);
        customUniforms.uP.value.set(startCornerX, cornerY);
      }

      if (isViewingTocRef.current) {
        const totalTocPages = getTotalTocPages(toc.length);
        const titleText = t.reader?.contents || 'Зміст книги';

        if (direction === 'next') {
          if (startFrom + 2 >= totalTocPages) return false;

          assignTexture(leafFrontTexture, getRenderedTocCanvas(toc, startFrom + 2, false, titleText, null));

          assignTexture(leafBackTexture, getRenderedTocCanvas(toc, startFrom + 3, true, titleText, null));

          assignTexture(rightTexture, getRenderedTocCanvas(toc, startFrom + 4, false, titleText, null));
        } else {
          if (startFrom <= 0) return false;

          assignTexture(leafFrontTexture, getRenderedTocCanvas(toc, startFrom + 1, true, titleText, null));

          assignTexture(leafBackTexture, getRenderedTocCanvas(toc, startFrom, false, titleText, null));

          assignTexture(leftTexture, getRenderedTocCanvas(toc, startFrom - 1, true, titleText, null));
        }

        if (leafMeshRef.current) leafMeshRef.current.visible = true;
        return true;
      }

      const currentPages = pagesRef.current;
      const total = totalPagesRef.current;

      if (direction === 'next') {
        if (startFrom + 2 >= totalEstimatedPages) return false;

        const title = bookRecord?.title || '';
        const frontCanvas = getRenderedPageCanvas(currentPages[startFrom + 1], startFrom + 2, title, false, total, undefined, marksOn(startFrom + 1), inkOn(startFrom + 1));
        assignTexture(leafFrontTexture, frontCanvas);

        const backCanvas = getRenderedPageCanvas(currentPages[startFrom + 2], startFrom + 3, title, true, total, undefined, marksOn(startFrom + 2), inkOn(startFrom + 2));
        assignTexture(leafBackTexture, backCanvas);

        const nextRightCanvas = getRenderedPageCanvas(currentPages[startFrom + 3], startFrom + 4, title, false, total, undefined, marksOn(startFrom + 3), inkOn(startFrom + 3));
        assignTexture(rightTexture, nextRightCanvas);
      } else {
        if (startFrom <= 0) return false;

        const title = bookRecord?.title || '';
        const frontCanvas = getRenderedPageCanvas(currentPages[startFrom], startFrom + 1, title, true, total, undefined, marksOn(startFrom), inkOn(startFrom));
        assignTexture(leafFrontTexture, frontCanvas);

        const backCanvas = getRenderedPageCanvas(currentPages[startFrom - 1], startFrom, title, false, total, undefined, marksOn(startFrom - 1), inkOn(startFrom - 1));
        assignTexture(leafBackTexture, backCanvas);

        const prevLeftCanvas = getRenderedPageCanvas(currentPages[startFrom - 2], startFrom - 1, title, true, total, undefined, marksOn(startFrom - 2), inkOn(startFrom - 2));
        assignTexture(leftTexture, prevLeftCanvas);
      }

      if (leafMeshRef.current) leafMeshRef.current.visible = true;
      return true;
    },
    [
      toc,
      bookRecord?.title,
      totalEstimatedPages,
      leafFrontTexture,
      leafBackTexture,
      rightTexture,
      leftTexture,
      t.reader?.contents,
      curlMaterial,
      curlGeomNext,
      curlGeomPrev,
      leafWidth,
    ]
  );

  const startFlipNext = useCallback(
    (cornerY = -leafHeight * 0.5) => {
      if (animRef.current.flipping) return;
      const startFrom = isViewingTocRef.current ? tocSpreadRef.current : currentPageRef.current;
      if (!prepareFlipLeaf('next', cornerY, startFrom)) return;

      animRef.current = {
        flipping: true,
        isDragging: false,
        elapsed: 0,
        duration: 0.38,
        startProgress: 0.0,
        targetProgress: 1.0,
        progress: 0.0,
        direction: 'next',
        fromPage: startFrom,
        cx: leafWidth,
        cy: cornerY,
        px: leafWidth,
        py: cornerY,
        roll: CURL_R0,
      };
    },
    [prepareFlipLeaf, leafWidth, leafHeight]
  );

  const startFlipPrev = useCallback(
    (cornerY = -leafHeight * 0.5) => {
      if (animRef.current.flipping) return;
      const startFrom = isViewingTocRef.current ? tocSpreadRef.current : currentPageRef.current;
      if (!prepareFlipLeaf('prev', cornerY, startFrom)) return;

      animRef.current = {
        flipping: true,
        isDragging: false,
        elapsed: 0,
        duration: 0.38,
        startProgress: 0.0,
        targetProgress: 1.0,
        progress: 0.0,
        direction: 'prev',
        fromPage: startFrom,
        cx: -leafWidth,
        cy: cornerY,
        px: -leafWidth,
        py: cornerY,
        roll: CURL_R0,
      };
    },
    [prepareFlipLeaf, leafWidth, leafHeight]
  );

  /**
   * Перескок одразу малює новий розворот (і записує його як показаний), тож перехід рахуємо тут: ефект розвороту
   * потім бачить той самий розворот і нічого не проявляє
   */
  const jumpTransition = (spread: number) =>
    spreadTransition(shownSpreadRef.current, { book: bookRecord?.uuid, spread, toc: false }, marksLiveRef.current);

  if (turnNextRef) turnNextRef.current = () => startFlipNext(-leafHeight * 0.5);
  if (turnPrevRef) turnPrevRef.current = () => startFlipPrev(-leafHeight * 0.5);
  if (jumpToPageRef) {
    jumpToPageRef.current = (pageNumber: number) => {
      if (isViewingTocRef.current) {
        document.body.style.cursor = '';
        setHoveredTocRow(null);
        setIsViewingToc(false);
        setTocSpread(0);
      }
      const targetPage = Math.max(0, Math.min(pageNumber, totalEstimatedPages - 1));
      const safeTarget = targetPage % 2 === 0 ? targetPage : targetPage - 1;
      setCurrentPage(safeTarget);
      updateStaticSpread(safeTarget, false, null, jumpTransition(safeTarget));
      debouncedSaveProgress(safeTarget, totalEstimatedPages);
    };
  }
  /** Перехід «зазирнути» (збіг пошуку, закладка): стрічка стає «↩ НАЗАД» і веде до місця, де читали */
  const jumpWithReturn = (pageIndex: number) => {
    if (animRef.current.flipping) return;
    const targetPage = Math.max(0, Math.min(pageIndex, totalEstimatedPages - 1));
    const spread = targetPage % 2 === 0 ? targetPage : targetPage - 1;
    // Місце читання: під відкритим змістом — сторінка, з якої його відкрили
    const readingPage = isViewingTocRef.current ? savedReadingPageRef.current ?? currentPageRef.current : currentPageRef.current;
    if (isViewingTocRef.current) {
      document.body.style.cursor = '';
      setHoveredTocRow(null);
      setIsViewingToc(false);
      setTocSpread(0);
      savedReadingPageRef.current = null;
    }
    if (returnToRef.current == null && spread !== readingPage) setReturnTo(readingPage);
    setCurrentPage(spread);
    updateStaticSpread(spread, false, null, jumpTransition(spread));
    // Місце читання не переносимо: зазирнули й закрили книжку — вона відкриється там, де читали.
    // Перегорнули далі від збігу — це вже читання, і перегортання саме збереже нове місце.
  };
  if (searchJumpRef) searchJumpRef.current = jumpWithReturn;

  /** Індекс лівої сторінки розвороту (чи лівої сторінки змісту), на якому закінчиться перегортання */
  const finalSpreadOf = (a: { direction: 'next' | 'prev'; fromPage: number }) => {
    const limit = (isViewingTocRef.current ? getTotalTocPages(toc.length) : totalEstimatedPages) - 2;
    return a.direction === 'next' ? Math.min(limit, a.fromPage + 2) : Math.max(0, a.fromPage - 2);
  };

  /**
   * Аркуш уже лежить на сусідній сторінці (або майже повернувся на місце) і закриває сторінку під собою. Саме зараз
   * міняємо її текстуру на ту, що буде після перегортання, і зберігаємо нову сторінку: підвантаження великих полотен
   * та оновлення стану можуть забрати десятки мілісекунд, а під аркушем цього не видно. Так в останньому кадрі
   * лишається тільки сховати аркуш, і між «динамічним» аркушем та статичною сторінкою немає ні стрибка, ні затримки.
   */
  const swapCoveredPage = (a: { direction: 'next' | 'prev'; fromPage: number; targetProgress: number }) => {
    const advancing = a.targetProgress === 1.0;
    // вперед аркуш лягає на ліву сторінку, назад — на праву; якщо перегортання скасовано — навпаки
    const coveredIsLeft = advancing === (a.direction === 'next');
    const target = coveredIsLeft ? leftTexture : rightTexture;
    const source = advancing ? leafBackTexture : leafFrontTexture;
    if (source.image) assignTexture(target, source.image as HTMLCanvasElement);
    if (!advancing) return;

    const finalSpread = finalSpreadOf(a);
    if (isViewingTocRef.current) {
      setTocSpread(finalSpread);
    } else {
      setCurrentPage(finalSpread);
      debouncedSaveProgress(finalSpread, totalEstimatedPages);
    }
  };

  const leftGeom = useMemo(() => new THREE.PlaneGeometry(pageWidth, pageHeight), [pageWidth, pageHeight]);
  const rightGeom = useMemo(() => new THREE.PlaneGeometry(pageWidth, pageHeight), [pageWidth, pageHeight]);

  useEffect(() => {
    return () => {
      leftGeom.dispose();
      rightGeom.dispose();
    };
  }, [leftGeom, rightGeom]);

  useFrame((state, delta) => {
    if (!deskRef.current || !bookGroupRef.current) return;

    const safeDelta = Math.min(delta, 0.033);

    // Книжка у спокої стоїть на BOOK_REST_Y; стіл торкається найнижчої точки книги — нижнього краю палітурки (вона лежить
    // глибше за сторінки, а книга нахилена), а не краю сторінок: на −2.25 стіл обрізав палітурку внизу, найбільше з боку
    // товстого блоку (див. DESK_TOP_Y).
    const targetBookY = active ? BOOK_REST_Y : -10.0;

    const bookDiff = targetBookY - bookGroupRef.current.position.y;
    if (Math.abs(bookDiff) > 0.0005) {
      bookGroupRef.current.position.y += bookDiff * (1 - Math.exp(-safeDelta * 8));
    } else {
      bookGroupRef.current.position.y = targetBookY;
    }

    if (active) {
      // наближення пливе до цілі коліщатка, а не стрибає
      const zoomGoal = zoomTargetRef.current;
      zoomFactorRef.current = approach(zoomFactorRef.current, zoomGoal, delta, ZOOM_EASE);
      if (Math.abs(zoomGoal - zoomFactorRef.current) < 1e-4) zoomFactorRef.current = zoomGoal;
      const z = zoomFactorRef.current;
      const camY = -0.45 - z * 0.7;
      const camZ = 5.35 - z * 1.6;

      // Огляд: камера йде за мишею, поки огляд увімкнено; інакше плавно вертається на місце. Поворот камери — лише
      // якщо його ввімкнули в налаштуваннях (типово книжка тільки зсувається по x і y).
      const look = lookRef.current;
      const looking = look.held || look.toggled;
      look.x = approach(look.x, looking ? state.pointer.x : 0, delta, looking ? 5 : 6);
      look.y = approach(look.y, looking ? state.pointer.y : 0, delta, looking ? 5 : 6);
      const off = lookOffset(look.x, look.y, z, getControls().lookRotate);

      camera.position.set(off.camX, camY + off.camY, camZ);
      camera.lookAt(off.targetX, BOOK_REST_Y + off.targetY, 1.9);

      // Зсув «об'єктива» (view offset): картинка зсувається праворуч без зміни перспективи, і клацання по сторінках
      // лишаються точними. Лише на стільки, щоб панель не закривала книжку, і не далі, ніж дозволяє правий край екрана.
      const cam = camera as THREE.PerspectiveCamera;
      const { width: W, height: H } = state.size;
      let want = 0;
      const panel = obstacleRef?.current;
      if (panel) {
        // шухляда масштабується (zoom): screenRect дає її справжній край і в старому Chromium
        const inset = screenRect(panel).right - gl.domElement.getBoundingClientRect().left + 16;
        cam.clearViewOffset();
        cam.updateMatrixWorld();
        bookGroupRef.current.updateWorldMatrix(true, false);
        let bookLeft = Infinity;
        let bookRight = -Infinity;
        for (const sx of [-1, 1]) {
          for (const sy of [-1, 1]) {
            shiftProbe
              .set(sx * (pageWidth + 0.08), sy * (pageHeight / 2 + 0.08), 0)
              .applyMatrix4(bookGroupRef.current.matrixWorld)
              .project(cam);
            const px = ((shiftProbe.x + 1) / 2) * W;
            bookLeft = Math.min(bookLeft, px);
            bookRight = Math.max(bookRight, px);
          }
        }
        want = Math.max(0, Math.min(inset - bookLeft, W - 16 - bookRight));
      }
      viewShiftRef.current += (want - viewShiftRef.current) * (1 - Math.exp(-safeDelta * 7));
      if (want === 0 && viewShiftRef.current < 0.5) viewShiftRef.current = 0;
      if (viewShiftRef.current > 0) cam.setViewOffset(W, H, -viewShiftRef.current, 0, W, H);
      else if (cam.view?.enabled) cam.clearViewOffset();
    } else if (viewShiftRef.current !== 0) {
      // лише свій зсув: на полиці кадр може зсувати шафа (колонка посилки, CameraRig)
      viewShiftRef.current = 0;
      (camera as THREE.PerspectiveCamera).clearViewOffset();
    }

    // Палітурка: точна проєкція з камери, щоб поле було однаковим з усіх боків (паралакс через нахил і різну глибину)
    const coverGroup = bookGroupRef.current;
    let lowestCover = Infinity;
    if (coverGroup && leftCoverRef.current && rightCoverRef.current) {
      coverGroup.updateWorldMatrix(true, false);
      coverCamLocal.copy(camera.position);
      coverGroup.worldToLocal(coverCamLocal);
      const applyCover = (mesh: THREE.Mesh, side: 'left' | 'right', block: number) => {
        const depth = block + 0.012;
        const r = coverRect(side, pageWidth, pageHeight, depth, coverCamLocal, COVER_RIM);
        mesh.scale.set(r.width, r.height, 1);
        mesh.position.set(r.centerX, r.centerY, -depth);
      };
      applyCover(leftCoverRef.current, 'left', blocksRef.current.left);
      applyCover(rightCoverRef.current, 'right', blocksRef.current.right);
      lowestCover = Math.min(coverLowestY(leftCoverRef.current), coverLowestY(rightCoverRef.current));
    }

    // Стіл їде разом з книжкою (книжка лежить на столі), але ніколи не вище за нижній край палітурки. Палітурка
    // перераховується за камерою, тож під час відкривання вона нижча, ніж у спокої: без цього поверхня столу на мить
    // зрізала б її нижню облямівку з боку товстого блоку.
    deskRef.current.position.y = deskTopY(bookGroupRef.current.position.y, DESK_OFFSET_Y, lowestCover, DESK_TOUCH);

    if (ribbonMeshRef.current) {
      const targetRibbonY = pageHeight / 2 + (ribbonHovered ? 0.045 : 0.03);
      ribbonMeshRef.current.position.y += (targetRibbonY - ribbonMeshRef.current.position.y) * 0.25;
    }

    const anim = animRef.current;
    const customUniforms = (curlMaterial as any).customUniforms;

    if (anim.flipping) {
      let isDone = false;

      if (!anim.isDragging) {
        anim.elapsed += safeDelta;
        const tLinear = Math.min(1.0, anim.elapsed / anim.duration);
        const tEased = easeOutCubic(tLinear);

        anim.progress = THREE.MathUtils.lerp(anim.startProgress, anim.targetProgress, tEased);

        if (tLinear >= 1.0) {
          anim.progress = anim.targetProgress;
          isDone = true;
        }

        const p = anim.progress;
        const isBottom = anim.cy < 0;

        const liftY = isBottom ? leafHeight * 0.3 : -leafHeight * 0.3;
        const yArc = Math.sin(p * Math.PI) * (1.0 - Math.pow(p, 1.6) * 0.9);
        // Наприкінці аркуш лягає: скруток зменшується, а складка доходить до корінця й вирівнюється вздовж нього
        // (див. pageFlipSettle). Інакше до самого кінця біля корінця лишалась би смужка старої сторінки.
        const corner = animatedCorner(p, anim.direction, anim.cx, leafWidth);
        anim.px = corner.px;
        anim.roll = corner.roll;
        anim.py = lerp(anim.cy + yArc * liftY, anim.cy, corner.settle);

        // Аркуш уже лежить рівно (або майже повернувся на місце): під ним тихо міняємо сторінку (див. swapCoveredPage)
        if (!earlySwapRef.current && (anim.targetProgress === 1.0 ? p >= SETTLE_TO : p <= 1 - SETTLE_TO)) {
          earlySwapRef.current = true;
          swapCoveredPage(anim);
        }
      }

      if (customUniforms) {
        customUniforms.uC.value.set(anim.cx, anim.cy);
        customUniforms.uP.value.set(anim.px, anim.py);
        customUniforms.uR0.value = anim.roll;
      }

      if (!anim.isDragging && isDone) {
        anim.flipping = false;
        anim.progress = 0;
        anim.elapsed = 0;

        // Зазвичай усе вже зроблено під аркушем; тут запасний варіант на випадок дуже короткої анімації
        if (!earlySwapRef.current) {
          earlySwapRef.current = true;
          swapCoveredPage(anim);
        }
        // Полотна вже в текстурах, тож повторного підвантаження немає (див. assignTexture): лишається сховати аркуш
        const settledSpread = anim.targetProgress === 1.0 ? finalSpreadOf(anim) : anim.fromPage;
        updateStaticSpread(settledSpread, isViewingTocRef.current, null);
        if (leafMeshRef.current) leafMeshRef.current.visible = false;
      }
    }
  });

  // Волокна столу: плитка у світових одиницях (див. boxUV.ts); у пофарбованих темах контраст знижено,
  // а в металевій волокон немає зовсім.
  const maxAniso = gl.capabilities.getMaxAnisotropy();
  const deskWoodTex = useMemo(() => {
    if (desk.grain <= 0) return null;
    const t = new THREE.CanvasTexture(softenCanvas(makeNeutralWoodCanvas('ovid-desk-surface'), 1 - desk.grain));
    t.colorSpace = THREE.SRGBColorSpace;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = maxAniso;
    return t;
  }, [desk.grain, maxAniso]);
  const deskGeo = useMemo(() => makeBoxWorldUV(14, 0.4, 8.5, { tileLen: 4, tileHeight: 2 }), []);
  useEffect(() => () => deskGeo.dispose(), [deskGeo]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!active) return;
      // Клавіші — з налаштувань керування (фізичні: в українській розкладці T друкує «е», а це та сама клавіша)
      const controls = getControls();
      if (isAction(e, 'flipNext', controls)) startFlipNext(-leafHeight * 0.5);
      else if (isAction(e, 'flipPrev', controls)) startFlipPrev(-leafHeight * 0.5);
      else if (isAction(e, 'contents', controls)) handleToggleTocBookmark();
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [active, startFlipNext, startFlipPrev, handleToggleTocBookmark, onClose, leafHeight]);

  const handleTocPageClick = useCallback(
    (clickX: number, clickY: number): boolean => {
      const isLeft = clickX < 0;
      const pageNum = isLeft ? tocSpreadRef.current + 1 : tocSpreadRef.current + 2;
      const { startIndex, maxItems, topOffset } = getTocPageInfo(pageNum);
      const rowHeight = TOC_LAYOUT.rowHeight;

      const canvasY = ((pageHeight / 2 - clickY) / pageHeight) * PAGE_FRAME.canvasHeight;
      const relativeY = canvasY - (topOffset - rowHeight / 2);
      const clickedRow = Math.floor(relativeY / rowHeight);

      if (clickedRow >= 0 && clickedRow < maxItems && startIndex + clickedRow < toc.length) {
        const item = toc[startIndex + clickedRow];
        if (item) {
          document.body.style.cursor = '';
          setHoveredTocRow(null);
          setIsViewingToc(false);
          setTocSpread(0);
          jumpToTocItem(item);
          return true;
        }
      }
      return false;
    },
    [toc, jumpToTocItem, pageHeight]
  );

  const handlePointerMoveGroup = useCallback(
    (e: any) => {
      if (toolRef.current && !isViewingTocRef.current) {
        document.body.style.cursor = TOOL_CURSOR[toolRef.current];
        return;
      }
      if (!isViewingTocRef.current || !bookGroupRef.current) return;
      e.stopPropagation();

      const localPoint = bookGroupRef.current.worldToLocal(e.point.clone());
      const isLeft = localPoint.x < 0;
      const pageNum = isLeft ? tocSpreadRef.current + 1 : tocSpreadRef.current + 2;
      const { startIndex, maxItems, topOffset } = getTocPageInfo(pageNum);
      const rowHeight = TOC_LAYOUT.rowHeight;

      const canvasY = ((pageHeight / 2 - localPoint.y) / pageHeight) * PAGE_FRAME.canvasHeight;
      const relativeY = canvasY - (topOffset - rowHeight / 2);
      const hoveredRow = Math.floor(relativeY / rowHeight);

      if (hoveredRow >= 0 && hoveredRow < maxItems && startIndex + hoveredRow < toc.length) {
        document.body.style.cursor = 'pointer';
        setHoveredTocRow((prev) => {
          if (prev?.pageNum === pageNum && prev?.rowIndex === hoveredRow) return prev;
          return { pageNum, rowIndex: hoveredRow };
        });
      } else {
        document.body.style.cursor = '';
        setHoveredTocRow((prev) => (prev !== null ? null : null));
      }
    },
    [toc, pageHeight]
  );

  const handlePointerOutGroup = useCallback(() => {
    if (isViewingTocRef.current) {
      document.body.style.cursor = '';
      setHoveredTocRow(null);
    } else if (toolRef.current && !toolDragRef.current) {
      document.body.style.cursor = '';
    }
  }, []);

  /** Точка книжки (локальні координати групи) → сторінка розвороту і місце на ній у частках */
  const locateOnSpread = useCallback(
    (lx: number, ly: number) => {
      const isLeft = lx < 0;
      const spread = currentPageRef.current;
      return {
        isLeft,
        pageIndex: isLeft ? spread : spread + 1,
        nx: isLeft ? (lx + pageWidth) / pageWidth : lx / pageWidth,
        ny: (pageHeight / 2 - ly) / pageHeight,
      };
    },
    [pageWidth, pageHeight]
  );

  const textPosAt = useCallback(
    (loc: { isLeft: boolean; pageIndex: number; nx: number; ny: number }): TextPos | null =>
      pageTextPosAt(
        pagesRef.current[loc.pageIndex],
        loc.pageIndex,
        bookRecord?.title || '',
        loc.isLeft,
        loc.nx * PAGE_FRAME.canvasWidth,
        loc.ny * PAGE_FRAME.canvasHeight
      ),
    [bookRecord?.title]
  );

  /** Нотатка на полях під точкою розвороту; null — там її немає */
  const noteAt = useCallback(
    (loc: { isLeft: boolean; pageIndex: number; nx: number; ny: number }): string | null =>
      pageNoteAt(
        pagesRef.current[loc.pageIndex],
        loc.pageIndex,
        bookRecord?.title || '',
        loc.isLeft,
        loc.nx * PAGE_FRAME.canvasWidth,
        loc.ny * PAGE_FRAME.canvasHeight
      ),
    [bookRecord?.title]
  );

  /** Живий штрих ручки: локальні координати книжки трохи над папером */
  const showLiveStroke = useCallback(
    (drag: { isLeft: boolean; points: number[] }) => {
      const mesh = strokeMeshRef.current;
      if (!mesh) return;
      const local: number[] = [];
      for (let i = 0; i + 1 < drag.points.length; i += 2) {
        local.push((drag.isLeft ? -pageWidth : 0) + drag.points[i] * pageWidth, pageHeight / 2 - drag.points[i + 1] * pageHeight);
      }
      if (local.length < 4) return;
      strokeRibbon(strokeGeo, local, ((penWidth / PAGE_FRAME.canvasWidth) * pageWidth) / 2, 0.004);
      mesh.visible = true;
    },
    [pageWidth, pageHeight, penWidth, strokeGeo]
  );

  // Інструменти нотаток: тягнуть мишею по сторінці (рух і відпускання ловимо на вікні, як і перегортання)
  useEffect(() => {
    const raycaster = new THREE.Raycaster();
    const mouse = new THREE.Vector2();
    const plane = new THREE.Plane();
    const hit = new THREE.Vector3();
    const quat = new THREE.Quaternion();
    const origin = new THREE.Vector3();

    const toLocal = (e: PointerEvent): THREE.Vector3 | null => {
      const group = bookGroupRef.current;
      if (!group) return null;
      const rect = gl.domElement.getBoundingClientRect();
      mouse.set(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
      raycaster.setFromCamera(mouse, camera);
      group.getWorldPosition(origin);
      group.getWorldQuaternion(quat);
      plane.setFromNormalAndCoplanarPoint(new THREE.Vector3(0, 0, 1).applyQuaternion(quat), origin);
      if (!raycaster.ray.intersectPlane(plane, hit)) return null;
      return group.worldToLocal(hit.clone());
    };

    const onMove = (e: PointerEvent) => {
      const drag = toolDragRef.current;
      if (!drag) return;
      const local = toLocal(e);
      if (!local) return;
      const handlers = toolHandlersRef.current;
      if (drag.kind === 'pen') {
        // штрих не переходить на іншу сторінку: притискаємо до країв своєї
        const nx = THREE.MathUtils.clamp(drag.isLeft ? (local.x + pageWidth) / pageWidth : local.x / pageWidth, 0, 1);
        const ny = THREE.MathUtils.clamp((pageHeight / 2 - local.y) / pageHeight, 0, 1);
        drag.points.push(nx, ny);
        showLiveStroke(drag);
        return;
      }
      const loc = locateOnSpread(local.x, local.y);
      if (drag.kind === 'eraser') {
        handlers.onErase?.(loc.pageIndex, textPosAt(loc), loc.nx, loc.ny, drag.stroke, noteAt(loc));
        return;
      }
      const pos = textPosAt(loc);
      if (!pos) return;
      const key = `${pos.page}:${pos.area}:${pos.block}:${pos.line}:${pos.char}`;
      if (key === drag.last) return;
      drag.last = key;
      drag.focus = pos;
      handlers.onTextDrag?.(drag.anchor, pos, false);
    };

    const onUp = () => {
      const drag = toolDragRef.current;
      if (!drag) return;
      toolDragRef.current = null;
      const handlers = toolHandlersRef.current;
      if (drag.kind === 'text') handlers.onTextDrag?.(drag.anchor, drag.focus, true);
      else if (drag.kind === 'pen') {
        handlers.onInkStroke?.(drag.page, drag.points);
        // живий штрих ховаємо, щойно сторінка перемалюється з готовим (див. ефект на ink); про всяк випадок — і так
        window.clearTimeout(strokeHideTimer.current);
        strokeHideTimer.current = window.setTimeout(() => {
          if (strokeMeshRef.current) strokeMeshRef.current.visible = false;
        }, 600);
      }
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
  }, [camera, gl, pageWidth, pageHeight, locateOnSpread, textPosAt, noteAt, showLiveStroke]);

  useEffect(() => () => window.clearTimeout(strokeHideTimer.current), []);

  useEffect(() => {
    const raycaster = new THREE.Raycaster();
    const mouse = new THREE.Vector2();
    const bookPlane = new THREE.Plane();
    const planeIntersectPoint = new THREE.Vector3();
    const worldQuat = new THREE.Quaternion();
    const worldPos = new THREE.Vector3();

    const onGlobalPointerMove = (e: PointerEvent) => {
      const dt = dragTrackingRef.current;
      if (!dt.active || !bookGroupRef.current) return;

      const rect = gl.domElement.getBoundingClientRect();
      mouse.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      mouse.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;

      raycaster.setFromCamera(mouse, camera);

      bookGroupRef.current.getWorldPosition(worldPos);
      bookGroupRef.current.getWorldQuaternion(worldQuat);
      const worldNormal = new THREE.Vector3(0, 0, 1).applyQuaternion(worldQuat);
      bookPlane.setFromNormalAndCoplanarPoint(worldNormal, worldPos);

      if (!raycaster.ray.intersectPlane(bookPlane, planeIntersectPoint)) return;

      const localPoint = bookGroupRef.current.worldToLocal(planeIntersectPoint.clone());
      const anim = animRef.current;

      const startCornerX = dt.direction === 'next' ? leafWidth : -leafWidth;

      if (!anim.isDragging) {
        const dx = localPoint.x - startCornerX;
        const dy = localPoint.y - dt.cornerY;

        if (Math.hypot(dx, dy) > 0.05) {
          const success = prepareFlipLeaf(dt.direction, dt.cornerY, dt.fromPage);
          if (!success) {
            dt.active = false;
            return;
          }

          animRef.current = {
            flipping: true,
            isDragging: true,
            elapsed: 0,
            duration: 0.38,
            startProgress: 0.0,
            progress: 0.01,
            targetProgress: 0.0,
            direction: dt.direction,
            fromPage: dt.fromPage,
            cx: startCornerX,
            cy: dt.cornerY,
            px: startCornerX,
            py: dt.cornerY,
            roll: CURL_R0,
          };
        }
        return;
      }

      let mousePx = localPoint.x;
      let mousePy = localPoint.y;

      if (dt.cornerY < 0) {
        mousePy = Math.max(mousePy, -leafHeight * 0.5);
      } else {
        mousePy = Math.min(mousePy, leafHeight * 0.5);
      }

      if (dt.direction === 'next') {
        mousePx = Math.min(mousePx, leafWidth);
      } else {
        mousePx = Math.max(mousePx, -leafWidth);
      }

      const distFromSpine = Math.hypot(mousePx, mousePy - dt.cornerY);
      if (distFromSpine > leafWidth) {
        const angle = Math.atan2(mousePy - dt.cornerY, mousePx);
        mousePx = Math.cos(angle) * leafWidth;
        mousePy = dt.cornerY + Math.sin(angle) * leafWidth;
      }

      const R0 = CURL_R0;
      const vEstimate = new THREE.Vector2(startCornerX - mousePx, dt.cornerY - mousePy);
      const vLen = vEstimate.length();

      let targetPx = mousePx;
      let targetPy = mousePy;

      if (vLen > 0.001) {
        const vDir = vEstimate.clone().normalize();
        targetPx = mousePx - Math.PI * R0 * vDir.x;
        targetPy = mousePy - Math.PI * R0 * vDir.y;
      }

      const endReach = restReach(leafWidth, CURL_R0);

      // Частка шляху за самим курсором (без обмеження колом): за нею вирішуємо, чи аркуш уже «ліг» на сусідню сторінку
      const rawProgress = THREE.MathUtils.clamp(
        dt.direction === 'next' ? (leafWidth - localPoint.x) / (2.0 * leafWidth) : (localPoint.x + leafWidth) / (2.0 * leafWidth),
        0.0,
        1.0
      );
      const settle = settleAt(rawProgress);
      const roll = curlRadiusAt(settle);
      // Кут аркуша, коли той лежить: складка біля корінця й паралельна йому, скруток майже нульовий
      const restPx = (dt.direction === 'next' ? -1 : 1) * restReach(leafWidth, roll);

      let dragPx: number;
      let dragProgress: number;
      if (dt.direction === 'next') {
        dragPx = THREE.MathUtils.clamp(targetPx, -endReach, leafWidth);
        dragProgress = THREE.MathUtils.clamp((leafWidth - mousePx) / (2.0 * leafWidth), 0.0, 1.0);
      } else {
        dragPx = THREE.MathUtils.clamp(targetPx, -leafWidth, endReach);
        dragProgress = THREE.MathUtils.clamp((mousePx - -leafWidth) / (2.0 * leafWidth), 0.0, 1.0);
      }
      // Наприкінці руху кут плавно переходить у положення «лежить». Інакше між краєм аркуша й корінцем лишалась щілина
      // (≈ 9 пікселів), крізь яку, поки тримаєш сторінку натиснутою, видно стару сторінку.
      anim.px = lerp(dragPx, restPx, settle);
      anim.py = lerp(targetPy, dt.cornerY, settle);
      anim.progress = lerp(dragProgress, 1.0, settle);
      anim.roll = roll;
    };

    const onGlobalPointerUp = () => {
      const dt = dragTrackingRef.current;
      if (!dt.active) return;
      dt.active = false;

      const anim = animRef.current;

      if (anim.isDragging) {
        anim.isDragging = false;
        anim.elapsed = 0;
        anim.startProgress = anim.progress;
        anim.targetProgress = anim.progress > 0.2 ? 1.0 : 0.0;
        // Якщо аркуш уже лежить (відпустили в кінці шляху), чекати нічого: лишилось підмінити сторінку й сховати аркуш
        const remaining = Math.abs(anim.targetProgress - anim.startProgress);
        anim.duration = remaining <= 1 - SETTLE_TO ? 0.04 : Math.max(0.18, 0.35 * remaining);
      } else {
        if (dt.isToc) {
          const clickedOnChapter = handleTocPageClick(dt.clickX, dt.clickY);
          if (!clickedOnChapter) {
            if (dt.direction === 'next') {
              startFlipNext(dt.cornerY);
            } else {
              startFlipPrev(dt.cornerY);
            }
          }
        } else {
          if (Math.abs(dt.clickX) >= pageWidth * 0.25) {
            if (dt.direction === 'next') {
              startFlipNext(dt.cornerY);
            } else {
              startFlipPrev(dt.cornerY);
            }
          }
        }
      }
    };

    window.addEventListener('pointermove', onGlobalPointerMove);
    window.addEventListener('pointerup', onGlobalPointerUp);
    return () => {
      window.removeEventListener('pointermove', onGlobalPointerMove);
      window.removeEventListener('pointerup', onGlobalPointerUp);
    };
  }, [camera, gl, prepareFlipLeaf, startFlipNext, startFlipPrev, handleTocPageClick, leafWidth, leafHeight, pageWidth]);

  const handlePointerDown = (e: any) => {
    e.stopPropagation();
    // колесо — огляд книжки, а не гортання чи позначка
    if (e.button === 1) return;
    if (animRef.current.flipping || !bookGroupRef.current) return;

    const localClick = bookGroupRef.current.worldToLocal(e.point.clone());
    const clickX = localClick.x;
    const clickY = localClick.y;

    // Увімкнено інструмент нотаток: сторінку не гортаємо — позначаємо
    const activeTool = toolRef.current;
    if (activeTool && !isViewingTocRef.current) {
      const loc = locateOnSpread(clickX, clickY);
      if (loc.nx < 0 || loc.nx > 1 || loc.ny < 0 || loc.ny > 1) return;
      const handlers = toolHandlersRef.current;
      if (activeTool === 'pen') {
        const drag = { kind: 'pen' as const, page: loc.pageIndex, isLeft: loc.isLeft, points: [loc.nx, loc.ny] };
        toolDragRef.current = drag;
        window.clearTimeout(strokeHideTimer.current);
      } else if (activeTool === 'eraser') {
        const stroke = ++eraseStrokeRef.current;
        toolDragRef.current = { kind: 'eraser', stroke };
        handlers.onErase?.(loc.pageIndex, textPosAt(loc), loc.nx, loc.ny, stroke, noteAt(loc));
      } else {
        // клік по нотатці на полях — відкрити її, а не виділяти
        const noteId = noteAt(loc);
        if (noteId) {
          handlers.onOpenNote?.(noteId);
          return;
        }
        const pos = textPosAt(loc);
        if (!pos) return;
        toolDragRef.current = { kind: 'text', anchor: pos, focus: pos, last: '' };
        handlers.onTextDrag?.(pos, pos, false);
      }
      return;
    }

    // Без інструмента: клік по нотатці на полях чи по тексту з нотаткою відкриває її, а не гортає сторінку
    if (!isViewingTocRef.current && (toolHandlersRef.current.onOpenNote || toolHandlersRef.current.onNoteAt)) {
      const loc = locateOnSpread(clickX, clickY);
      if (loc.nx >= 0 && loc.nx <= 1 && loc.ny >= 0 && loc.ny <= 1) {
        const noteId = noteAt(loc);
        if (noteId) {
          toolHandlersRef.current.onOpenNote?.(noteId);
          return;
        }
        const pos = toolHandlersRef.current.onNoteAt ? textPosAt(loc) : null;
        if (pos?.onLine && toolHandlersRef.current.onNoteAt?.(pos)) return;
      }
    }

    const cornerY = clickY < 0 ? -leafHeight * 0.5 : leafHeight * 0.5;
    const direction: 'next' | 'prev' = clickX > 0 ? 'next' : 'prev';
    const startFrom = isViewingTocRef.current ? tocSpreadRef.current : currentPageRef.current;

    dragTrackingRef.current = {
      active: true,
      direction,
      cornerY,
      fromPage: startFrom,
      clickX,
      clickY,
      isToc: isViewingTocRef.current,
    };
  };

  // Товщина блоку сторінок: ліворуч росте з прочитаним, праворуч зменшується
  const readProgress =
    totalEstimatedPages > 2 ? THREE.MathUtils.clamp(currentPage / (totalEstimatedPages - 2), 0, 1) : 0;
  const leftBlock = MIN_BLOCK_THICKNESS + MAX_BLOCK_THICKNESS * readProgress;
  const rightBlock = MIN_BLOCK_THICKNESS + MAX_BLOCK_THICKNESS * (1 - readProgress);
  blocksRef.current = { left: leftBlock, right: rightBlock };

  return (
    <>
      <group ref={deskRef} position={[0, -10, 1.4]}>
        <mesh position={[0, -0.2, 0]} receiveShadow geometry={deskGeo}>
          <meshStandardMaterial
            key={deskWoodTex ? 'desk-wood' : 'desk-plain'}
            map={deskWoodTex}
            color={desk.color}
            roughness={desk.roughness}
            metalness={desk.metalness}
          />
        </mesh>
        <mesh position={[0, -0.05, 4.2]} receiveShadow>
          <boxGeometry args={[14, 0.1, 0.2]} />
          <meshStandardMaterial color={desk.edge} roughness={0.6} />
        </mesh>
        {/* М'яка тінь під книжкою на столі: книжка спирається нижнім краєм (z ≈ 2.24 у світі) на стіл, тож без неї
            вона «висить» у повітрі. Прожектор стоїть попереду, і справжня тінь лягає за книжку, з камери її не видно.
            Без polygonOffset: площина лежить на 0.004 над столом (цього досить проти z-fighting), а зміщення глибини
            до камери при пологому куті зору малювало тінь поверх нижніх рядків палітурки, що ледь торкається столу
            (облямівка з боку товстого блоку тоншала на 1–2 px і біля корінця виникала сходинка). */}
        <mesh position={[0, 0.004, 0.86]} rotation={[-Math.PI / 2, 0, 0]} renderOrder={1} raycast={() => null}>
          <planeGeometry args={[pageWidth * 2 + 0.7, 1.05]} />
          <meshBasicMaterial
            map={getContactShadowTexture()}
            color="#000000"
            transparent
            opacity={CONTACT_SHADOW_OPACITY * 0.8}
            depthWrite={false}
            toneMapped={false}
          />
        </mesh>
      </group>

      <group
        ref={bookGroupRef}
        position={[0, -10, 1.9]}
        rotation={[BOOK_TILT, 0, 0]}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMoveGroup}
        onPointerOut={handlePointerOutGroup}
      >
        <mesh ref={leftCoverRef} position={[-pageWidth / 2, 0, -leftBlock - 0.012]}>
          <boxGeometry args={[1, 1, 0.02]} />
          <meshStandardMaterial color={bookRecord?.spineColor || '#182436'} roughness={0.6} />
        </mesh>
        <mesh ref={rightCoverRef} position={[pageWidth / 2, 0, -rightBlock - 0.012]}>
          <boxGeometry args={[1, 1, 0.02]} />
          <meshStandardMaterial color={bookRecord?.spineColor || '#182436'} roughness={0.6} />
        </mesh>

        <mesh position={[-pageWidth / 2 - 0.01, 0, -leftBlock / 2 - 0.002]}>
          <boxGeometry args={[pageWidth - 0.02, pageHeight - 0.02, leftBlock]} />
          <meshStandardMaterial color={bookRecord?.edgeColor || '#ede4d4'} roughness={0.9} />
        </mesh>
        <mesh position={[pageWidth / 2 + 0.01, 0, -rightBlock / 2 - 0.002]}>
          <boxGeometry args={[pageWidth - 0.02, pageHeight - 0.02, rightBlock]} />
          <meshStandardMaterial color={bookRecord?.edgeColor || '#ede4d4'} roughness={0.9} />
        </mesh>

        <BookmarkTabs3D
          bookKey={bookRecord?.uuid}
          bookmarks={bookmarks ?? NO_BOOKMARKS}
          spread={currentPage}
          total={totalEstimatedPages}
          leftBlock={leftBlock}
          rightBlock={rightBlock}
          pageWidth={pageWidth}
          pageHeight={pageHeight}
          onJump={jumpWithReturn}
        />

        <mesh
          ref={ribbonMeshRef}
          position={[pageWidth * 0.46, pageHeight / 2 + 0.03, -0.01]}
          onPointerDown={(e) => {
            e.stopPropagation();
          }}
          onPointerUp={(e) => {
            e.stopPropagation();
            if (e.button === 1) return;
            handleToggleTocBookmark();
          }}
          onClick={(e) => {
            e.stopPropagation();
          }}
          onPointerOver={(e) => {
            e.stopPropagation();
            setRibbonHovered(true);
            document.body.style.cursor = 'pointer';
          }}
          onPointerOut={() => {
            setRibbonHovered(false);
            document.body.style.cursor = '';
          }}
        >
          <planeGeometry args={[0.34, 0.09]} />
          <meshBasicMaterial map={shownRibbonTex} transparent depthWrite={false} toneMapped={false} />
        </mesh>

        <mesh geometry={leftGeom} position={[-pageWidth / 2, 0, 0]}>
          <meshBasicMaterial map={leftTexture} />
        </mesh>

        <mesh geometry={rightGeom} position={[pageWidth / 2, 0, 0]}>
          <meshBasicMaterial map={rightTexture} />
        </mesh>

        {/* Попередня версія сторінки тане над новою: гумка, нотатка, Ctrl+Z, знайдене пошуком (pageFade.ts) */}
        <mesh ref={leftFadeRef} geometry={leftGeom} position={[-pageWidth / 2, 0, 0.0006]} visible={false} raycast={() => null}>
          <meshBasicMaterial map={leftFadeTexture} transparent opacity={0} depthWrite={false} />
        </mesh>
        <mesh ref={rightFadeRef} geometry={rightGeom} position={[pageWidth / 2, 0, 0.0006]} visible={false} raycast={() => null}>
          <meshBasicMaterial map={rightFadeTexture} transparent opacity={0} depthWrite={false} />
        </mesh>

        <mesh
          ref={leafMeshRef}
          geometry={leafDirection === 'next' ? curlGeomNext : curlGeomPrev}
          material={curlMaterial}
          position={[0, 0, 0]}
          visible={false}
        />

        {/* Живий штрих ручки, поки його ведуть; готовий малюється вже на самій сторінці */}
        <mesh ref={strokeMeshRef} geometry={strokeGeo} material={strokeMat} visible={false} renderOrder={3} raycast={() => null} />
      </group>
    </>
  );
};

export default ReadingDesk3D;
