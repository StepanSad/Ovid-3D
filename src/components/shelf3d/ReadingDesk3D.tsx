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
import {
  useBookPages,
  getRenderedPageCanvas,
  getRenderedTocCanvas,
  getTocPageInfo,
  getTotalTocPages,
  PAGE_FRAME,
  TOC_LAYOUT,
} from './useBookPages';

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
}

// Ширина сторінки виводиться зі співвідношення полотна (PAGE_FRAME), щоб текст ніколи не розтягувався.
const PAGE_HEIGHT = 1.75;
const PAGE_WIDTH = PAGE_HEIGHT * (PAGE_FRAME.canvasWidth / PAGE_FRAME.canvasHeight);
/** Нахил розкритої книги до камери (радіани). Більший нахил краще показує торець блоку сторінок. */
const BOOK_TILT = -0.4;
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
function assignTexture(tex: THREE.Texture, canvas: HTMLCanvasElement) {
  if (tex.image === canvas) return;
  tex.image = canvas;
  tex.needsUpdate = true;
}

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

  useEffect(() => () => ribbonTexture.dispose(), [ribbonTexture]);

  useEffect(() => {
    if (!controls) return;
    const previousState = controls.enabled;
    if (active) controls.enabled = false;
    return () => {
      controls.enabled = previousState;
    };
  }, [active, controls]);

  useEffect(() => {
    const onWheel = (e: WheelEvent) => {
      if (!active) return;
      if (Math.abs(e.deltaY) < 8) return;
      e.preventDefault();

      const delta = e.deltaY > 0 ? -0.15 : 0.15;
      zoomFactorRef.current = THREE.MathUtils.clamp(zoomFactorRef.current + delta, 0.0, 1.0);
    };

    const dom = gl.domElement;
    dom.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      dom.removeEventListener('wheel', onWheel);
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

  useEffect(() => {
    const maxAniso = gl.capabilities.getMaxAnisotropy();
    [leftTexture, rightTexture, leafFrontTexture, leafBackTexture].forEach((tex) => {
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
    };
  }, [leftTexture, rightTexture, leafFrontTexture, leafBackTexture, gl]);

  const updateStaticSpread = useCallback(
    (spreadLeft: number, isTocMode = isViewingTocRef.current, hoveredRow = hoveredTocRow) => {
      if (isTocMode) {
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
            assignTexture(leftTexture, getRenderedPageCanvas(curPages[spreadLeft], spreadLeft + 1, title, true, currentTotal, undefined, marksOn(spreadLeft)));
            assignTexture(rightTexture, getRenderedPageCanvas(curPages[spreadLeft + 1], spreadLeft + 2, title, false, currentTotal, undefined, marksOn(spreadLeft + 1)));
          }
        };

        const lCanvas = getRenderedPageCanvas(currentPages[spreadLeft], spreadLeft + 1, bookRecord?.title || '', true, total, onImgReady, marksOn(spreadLeft));
        assignTexture(leftTexture, lCanvas);

        const rCanvas = getRenderedPageCanvas(currentPages[spreadLeft + 1], spreadLeft + 2, bookRecord?.title || '', false, total, onImgReady, marksOn(spreadLeft + 1));
        assignTexture(rightTexture, rCanvas);
      }
    },
    [toc, bookRecord?.title, leftTexture, rightTexture, t.reader?.contents, hoveredTocRow]
  );

  useEffect(() => {
    if (!animRef.current.flipping) {
      if (isViewingToc) {
        updateStaticSpread(tocSpread, true, hoveredTocRow);
      } else {
        updateStaticSpread(currentPage, false, null);
      }
    }
  }, [currentPage, tocSpread, isViewingToc, updateStaticSpread, pages, totalEstimatedPages, toc, hoveredTocRow, highlights]);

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
        const frontCanvas = getRenderedPageCanvas(currentPages[startFrom + 1], startFrom + 2, title, false, total, undefined, marksOn(startFrom + 1));
        assignTexture(leafFrontTexture, frontCanvas);

        const backCanvas = getRenderedPageCanvas(currentPages[startFrom + 2], startFrom + 3, title, true, total, undefined, marksOn(startFrom + 2));
        assignTexture(leafBackTexture, backCanvas);

        const nextRightCanvas = getRenderedPageCanvas(currentPages[startFrom + 3], startFrom + 4, title, false, total, undefined, marksOn(startFrom + 3));
        assignTexture(rightTexture, nextRightCanvas);
      } else {
        if (startFrom <= 0) return false;

        const title = bookRecord?.title || '';
        const frontCanvas = getRenderedPageCanvas(currentPages[startFrom], startFrom + 1, title, true, total, undefined, marksOn(startFrom));
        assignTexture(leafFrontTexture, frontCanvas);

        const backCanvas = getRenderedPageCanvas(currentPages[startFrom - 1], startFrom, title, false, total, undefined, marksOn(startFrom - 1));
        assignTexture(leafBackTexture, backCanvas);

        const prevLeftCanvas = getRenderedPageCanvas(currentPages[startFrom - 2], startFrom - 1, title, true, total, undefined, marksOn(startFrom - 2));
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
      updateStaticSpread(safeTarget, false, null);
      debouncedSaveProgress(safeTarget, totalEstimatedPages);
    };
  }
  if (searchJumpRef) {
    searchJumpRef.current = (pageIndex: number) => {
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
      updateStaticSpread(spread, false, null);
      // Місце читання не переносимо: зазирнули й закрили книжку — вона відкриється там, де читали.
      // Перегорнули далі від збігу — це вже читання, і перегортання саме збереже нове місце.
    };
  }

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
      const z = zoomFactorRef.current;
      const camY = -0.45 - z * 0.7;
      const camZ = 5.35 - z * 1.6;

      camera.position.set(0.0, camY, camZ);
      camera.lookAt(0.0, BOOK_REST_Y, 1.9);

      // Зсув «об'єктива» (view offset): картинка зсувається праворуч без зміни перспективи, і клацання по сторінках
      // лишаються точними. Лише на стільки, щоб панель не закривала книжку, і не далі, ніж дозволяє правий край екрана.
      const cam = camera as THREE.PerspectiveCamera;
      const { width: W, height: H } = state.size;
      let want = 0;
      const panel = obstacleRef?.current;
      if (panel) {
        const inset = panel.getBoundingClientRect().right - gl.domElement.getBoundingClientRect().left + 16;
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
    } else if (viewShiftRef.current !== 0 || (camera as THREE.PerspectiveCamera).view?.enabled) {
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
      if (e.key === 'ArrowRight' || e.key === ' ' || e.key === 'Space') startFlipNext(-leafHeight * 0.5);
      if (e.key === 'ArrowLeft') startFlipPrev(-leafHeight * 0.5);
      // За фізичною клавішею: в українській розкладці T друкує «е», і перевірка літери не спрацьовувала
      if (e.code === 'KeyT' || e.key === 't' || e.key === 'T') handleToggleTocBookmark();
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
    }
  }, []);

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
    if (animRef.current.flipping || !bookGroupRef.current) return;

    const localClick = bookGroupRef.current.worldToLocal(e.point.clone());
    const clickX = localClick.x;
    const clickY = localClick.y;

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

        <mesh
          ref={ribbonMeshRef}
          position={[pageWidth * 0.46, pageHeight / 2 + 0.03, -0.01]}
          onPointerDown={(e) => {
            e.stopPropagation();
          }}
          onPointerUp={(e) => {
            e.stopPropagation();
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
          <meshBasicMaterial map={ribbonTexture} transparent depthWrite={false} toneMapped={false} />
        </mesh>

        <mesh geometry={leftGeom} position={[-pageWidth / 2, 0, 0]}>
          <meshBasicMaterial map={leftTexture} />
        </mesh>

        <mesh geometry={rightGeom} position={[pageWidth / 2, 0, 0]}>
          <meshBasicMaterial map={rightTexture} />
        </mesh>

        <mesh
          ref={leafMeshRef}
          geometry={leafDirection === 'next' ? curlGeomNext : curlGeomPrev}
          material={curlMaterial}
          position={[0, 0, 0]}
          visible={false}
        />
      </group>
    </>
  );
};

export default ReadingDesk3D;