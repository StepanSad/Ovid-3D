import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { Canvas, useFrame, useThree, ThreeEvent } from '@react-three/fiber';
import { db, BookRecord, loadBookWithData } from '../../db';
import { useI18n } from '../../i18n';
import {
  Book,
  ShelfMoveTarget,
  ShelfSlot,
  ShelfUploadTarget,
  UserBookProgress,
  TranslationProgress,
} from './types';
import {
  BAY_PITCH,
  BOOK_DEPTH,
  BOOK_GAP,
  BOOK_HEIGHT,
  DEFAULT_SPINE_RATIO,
  DIVIDER_T,
  DropTarget,
  PlacedShelfLabel,
  ROW_HEIGHT,
  ShelfLayout,
  clampSpineRatio,
  layoutBooks,
  pickMostRecentRead,
  bookFocusPoint,
  resolveDropTarget,
  rowYCenters,
} from './layout';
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
import {
  makeCavityShadeCanvas,
  makeNeutralPanelCanvas,
  makeNeutralWoodCanvas,
  seededRandom,
} from './woodTexture';
import {
  getShelfTheme,
  loadShelfThemePref,
  type ShelfSurface,
  type ShelfStructure,
} from './shelfThemes';
import { ReadingDesk3D } from './ReadingDesk3D';
import { parseFullEpub, LAYOUT_VERSION } from './useBookPages';
import { makeBoxWorldUV } from './boxUV';
import { CONTACT_SHADOW_OPACITY, getContactShadowTexture } from './contactShadow';
import { isPdfBuffer } from '../../utils/fileFormat';
import './BookShelf3D.css';

const studioEnvCache = new WeakMap<THREE.WebGLRenderer, THREE.Texture>();
function getStudioEnvMap(gl: THREE.WebGLRenderer): THREE.Texture {
  let tex = studioEnvCache.get(gl);
  if (!tex) {
    const pmrem = new THREE.PMREMGenerator(gl);
    tex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();
    studioEnvCache.set(gl, tex);
  }
  return tex;
}

export interface BookShelf3DProps {
  books: Book[];
  shelfSlots: ShelfSlot[];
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
  onSaveSlotLabel?: (slotId: number, label: string) => Promise<boolean>;
  onReadingStateChange?: (isReading: boolean) => void;
  onProgressChange?: (bookUuid: string, progress: number) => void;
}

const DRAG_START_PX_MOUSE = 6;
const DRAG_START_PX_TOUCH = 10;
const CLOTH_FALLBACK = '#3a3026';
const RIBBON_RED = '#a63d2b';
const MIN_ZOOM = 2.5;
const FOCUSED_MIN_ZOOM = 4.4;
const OPEN_FOCUS_BIAS = 0.6;
const SHELF_LABEL_HEIGHT = 0.084;
const SHELF_LABEL_FONT = '900 58px Arial, Helvetica, sans-serif';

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

function makeShelfLabelCanvas(text: string): HTMLCanvasElement {
  const measureCanvas = document.createElement('canvas');
  const measureCtx = measureCanvas.getContext('2d');
  const textWidth = (() => {
    if (!measureCtx) return 520;
    measureCtx.font = SHELF_LABEL_FONT;
    return Math.ceil(measureCtx.measureText(text).width);
  })();

  const c = document.createElement('canvas');
  c.width = Math.max(780, textWidth + 150);
  c.height = 132;
  const ctx = c.getContext('2d');
  if (!ctx) return c;

  ctx.clearRect(0, 0, c.width, c.height);
  ctx.fillStyle = 'rgba(0, 0, 0, 0.34)';
  ctx.fillRect(30, 11, c.width - 60, 116);

  ctx.fillStyle = '#11100e';
  ctx.fillRect(20, 4, c.width - 40, 116);
  ctx.fillStyle = '#24211d';
  ctx.fillRect(20, 4, c.width - 40, 18);
  ctx.fillStyle = '#050504';
  ctx.fillRect(20, 107, c.width - 40, 13);
  ctx.fillRect(20, 4, 20, 116);
  ctx.fillRect(c.width - 40, 4, 20, 116);

  ctx.fillStyle = '#f6f4ed';
  ctx.fillRect(48, 30, c.width - 96, 64);
  ctx.strokeStyle = '#d0cabd';
  ctx.lineWidth = 2;
  ctx.strokeRect(48, 30, c.width - 96, 64);

  const noise = seededRandom(`shelf-label-${text}`);
  ctx.globalAlpha = 0.1;
  for (let i = 0; i < 1200; i++) {
    const v = 120 + Math.floor(noise() * 80);
    ctx.fillStyle = `rgb(${v}, ${v}, ${v})`;
    ctx.fillRect(48 + noise() * (c.width - 96), 30 + noise() * 64, 1, 1);
  }
  ctx.globalAlpha = 1;

  ctx.fillStyle = '#050505';
  ctx.font = SHELF_LABEL_FONT;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, c.width / 2, 63);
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

function ShelfLabel({ label, y, editable, hidden, onEdit, dragDist }: any) {
  const [hovered, setHovered] = useState(false);
  const materialRef = useRef<THREE.MeshBasicMaterial>(null);
  const isGhost = !label.text;

  const art = useMemo(() => {
    const canvas = makeShelfLabelCanvas(label.text);
    const t = new THREE.CanvasTexture(canvas);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 8;
    return { texture: t, width: SHELF_LABEL_HEIGHT * (canvas.width / canvas.height) };
  }, [label.text]);
  useEffect(() => () => art.texture.dispose(), [art]);

  useEffect(() => {
    if (hidden) setHovered(false);
  }, [hidden]);

  useEffect(() => {
    if (!editable || hidden) return;
    document.body.style.cursor = hovered ? 'pointer' : '';
    return () => {
      document.body.style.cursor = '';
    };
  }, [hovered, editable, hidden]);

  useFrame((_, delta) => {
    const m = materialRef.current;
    if (!m) return;
    const target = isGhost ? (hovered ? 1 : 0.5) : (hovered && editable ? 0.82 : 1);
    m.opacity += (target - m.opacity) * (1 - Math.exp(-delta * 10));
  });

  const handleClick = useCallback(
    (e: ThreeEvent<MouseEvent>) => {
      if (!editable || !onEdit) return;
      e.stopPropagation();
      if (dragDist.current > 12) return;
      onEdit(label);
    },
    [editable, onEdit, label, dragDist]
  );

  return (
    <group>
      <mesh position={[label.left + art.width / 2, y, BOOK_DEPTH / 2 + 0.15]} renderOrder={5}>
        <meshBasicMaterial ref={materialRef} map={art.texture} transparent opacity={isGhost ? 0 : 1} depthWrite={false} toneMapped={false} />
        <planeGeometry args={[art.width, SHELF_LABEL_HEIGHT]} />
      </mesh>
      {editable && !hidden && (
        <mesh
          position={[label.left + art.width / 2, y - SHELF_LABEL_HEIGHT / 2, BOOK_DEPTH / 2 + 0.16]}
          onClick={handleClick}
          onPointerOver={(e) => {
            e.stopPropagation();
            setHovered(true);
          }}
          onPointerOut={() => setHovered(false)}
        >
          <planeGeometry args={[art.width * 1.15, SHELF_LABEL_HEIGHT * 2]} />
          <meshBasicMaterial transparent opacity={0} depthWrite={false} />
        </mesh>
      )}
    </group>
  );
}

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
}: any) {
  const { camera, gl } = useThree();
  const group = useRef<THREE.Group>(null);
  const mesh = useRef<THREE.Mesh>(null);
  const contact = useRef<THREE.Mesh>(null);
  const [hovered, setHovered] = useState(false);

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
  const lastCandidate = useRef<DropTarget | null>(null);
  const lastShiftKey = useRef<string | null>(null);
  const justDragged = useRef(false);

  const handlePointerDown = useCallback((e: ThreeEvent<PointerEvent>) => {
    if (isModalOpen || !draggable || processing) return;
    if (dragPointerId.current !== null) return;
    e.stopPropagation();
    (e.target as Element).setPointerCapture?.(e.pointerId);
    dragStart.current = { x: e.clientX, y: e.clientY, pointerId: e.pointerId, moved: false };
    dragPointerId.current = e.pointerId;
  }, [draggable, processing, dragPointerId, isModalOpen]);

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

    const candidate = resolveDropTarget(hitScratch.x, hitScratch.y, layout, book.uuid);
    lastCandidate.current = candidate;

    const shiftKey = candidate ? `${candidate.rowCoord}:${candidate.colCoord}:${candidate.insertIndex}` : null;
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

  const ribbonMat = useMemo(() => new THREE.MeshStandardMaterial({ color: RIBBON_RED, roughness: 0.55 }), []);
  useEffect(() => () => ribbonMat.dispose(), [ribbonMat]);
  const ribbonBase = useMemo(() => new THREE.Color(RIBBON_RED), []);

  const glRef = useThree((s) => s.gl);
  const bookEnvMap = useMemo(() => getStudioEnvMap(glRef), [glRef]);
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
    group.current?.position.set(position[0], restY, restZ);
  }, []);

  useFrame((state, delta) => {
    const g = group.current;
    if (!g) return;
    const isDragging = draggingUuid.current === book.uuid;
    const k = 1 - Math.exp(-delta * (isDragging ? 20 : 7));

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

    g.position.x += (tx - g.position.x) * k;
    g.position.y += (ty - g.position.y) * k;
    g.position.z += (tz - g.position.z) * k;
    g.rotation.y += (ry - g.rotation.y) * k;
    g.rotation.z += (rz - g.rotation.z) * k;
    g.scale.setScalar(g.scale.x + (ts - g.scale.x) * k);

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
    }
  });

  const geometry = useMemo(() => new RoundedBoxGeometry(width, bookHeight, bookDepth, 2, 0.022), [width, bookHeight, bookDepth]);
  useEffect(() => () => geometry.dispose(), [geometry]);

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
      {isRecent && !processing && (
        <group>
          <mesh material={ribbonMat} position={[0, bookHeight / 2 + 0.004, bookDepth / 2 - 0.045]}>
            <boxGeometry args={[Math.min(0.026, width * 0.55), 0.008, 0.09]} />
          </mesh>
          <mesh material={ribbonMat} position={[0, bookHeight / 2 - 0.058, bookDepth / 2 + 0.006]}>
            <boxGeometry args={[Math.min(0.026, width * 0.55), 0.12, 0.006]} />
          </mesh>
        </group>
      )}
    </group>
  );
}

function UploadPlaceholder({ target, y, hidden, onUpload, dragDist, themeId }: any) {
  const [hovered, setHovered] = useState(false);
  const bookHeight = BOOK_HEIGHT * 0.94;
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
          if (!hidden) setHovered(true);
        }}
        onPointerOut={() => setHovered(false)}
        onClick={(e) => {
          e.stopPropagation();
          if (hidden || dragDist.current > 12) return;
          onUpload({ shelfSlotId: target.shelfSlotId, row: target.rowCoord, col: target.colCoord, label: target.label ?? null });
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

function lerpSurface(mat: THREE.MeshStandardMaterial, target: ShelfSurface, targetColor: THREE.Color, k: number) {
  mat.color.lerp(targetColor, k);
  mat.roughness += (target.roughness - mat.roughness) * k;
  mat.metalness += (target.metalness - mat.metalness) * k;
}

function Bookcase({ totalRows, totalCols, slotLabels, onEditLabel, labelsHidden, dragDist, themeId }: any) {
  const rows = rowYCenters(totalRows);
  const width = totalCols * BAY_PITCH + DIVIDER_T;
  const boardT = 0.09;
  const depth = BOOK_DEPTH + 0.3;
  const headroom = 0.18;
  const topY = rows[0] + BOOK_HEIGHT / 2 + headroom;
  const bottomY = rows[rows.length - 1] - BOOK_HEIGHT / 2 - boardT;
  const height = topY - bottomY;
  const midY = (topY + bottomY) / 2;

  const dividerXs = useMemo(() => {
    const xs: number[] = [];
    for (let i = 1; i < totalCols; i++) xs.push((i - totalCols / 2) * BAY_PITCH);
    return xs;
  }, [totalCols]);

  // Волокна дерева: UV геометрії вже в світових одиницях (див. boxUV.ts), тож текстура повторюється без розтягування
  const maxAniso = useThree((st) => st.gl.capabilities.getMaxAnisotropy());
  const boardTex = useMemo(() => {
    const t = new THREE.CanvasTexture(makeNeutralWoodCanvas('ovid-boards'));
    t.colorSpace = THREE.SRGBColorSpace;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = maxAniso;
    return t;
  }, [maxAniso]);
  const sideTex = useMemo(() => {
    const t = new THREE.CanvasTexture(makeNeutralWoodCanvas('ovid-sides'));
    t.colorSpace = THREE.SRGBColorSpace;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = maxAniso;
    return t;
  }, [maxAniso]);
  const backTex = useMemo(() => {
    const t = new THREE.CanvasTexture(makeNeutralPanelCanvas('ovid-back'));
    t.colorSpace = THREE.SRGBColorSpace;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = maxAniso;
    return t;
  }, [maxAniso]);
  useEffect(() => {
    backTex.repeat.set(width / 3.2, (height + boardT) / 3.2);
  }, [backTex, width, height, boardT]);

  // Геометрія з UV у світових одиницях. Дошки трохи виступають уперед відносно стійок: інакше їхні передні грані
  // лежали б в одній площині зі стійками й у кутах «билися» (z-fighting) — звідси смуги й шви на з'єднаннях.
  const BOARD_FRONT_PROTRUDE = 0.012;
  const boardGeo = useMemo(() => makeBoxWorldUV(width, boardT, depth + BOARD_FRONT_PROTRUDE), [width, boardT, depth]);
  const sideGeo = useMemo(() => makeBoxWorldUV(0.18, height + boardT, depth, { vertical: true }), [height, boardT, depth]);
  const dividerGeo = useMemo(
    () => makeBoxWorldUV(DIVIDER_T, height + boardT, depth - 0.06, { vertical: true }),
    [height, boardT, depth]
  );
  const cavityTex = useMemo(() => new THREE.CanvasTexture(makeCavityShadeCanvas()), []);

  const initialThemeRef = useRef(getShelfTheme(loadShelfThemePref()).structure);
  const grainUniform = useRef({ value: initialThemeRef.current.grain });
  const gl = useThree((s) => s.gl);
  const envMap = useMemo(() => getStudioEnvMap(gl), [gl]);

  const caseMats = useMemo(() => {
    const init = getShelfTheme(loadShelfThemePref());
    const make = (s: ShelfSurface, map: THREE.Texture) => {
      const mat = new THREE.MeshStandardMaterial({
        map,
        color: s.color,
        roughness: s.roughness,
        metalness: s.metalness,
        envMap,
        envMapIntensity: init.structure.chrome * 0.5,
      });
      mat.onBeforeCompile = (shader) => {
        shader.uniforms.uGrainMix = grainUniform.current;
        shader.fragmentShader =
          'uniform float uGrainMix;\n' +
          shader.fragmentShader.replace(
            '#include <map_fragment>',
            `#ifdef USE_MAP
              vec4 sampledDiffuseColor = texture2D( map, vMapUv );
              sampledDiffuseColor.rgb = mix( vec3(1.0), sampledDiffuseColor.rgb, uGrainMix );
              diffuseColor *= sampledDiffuseColor;
            #endif`
          );
      };
      return mat;
    };
    return {
      board: make(init.board, boardTex),
      side: make(init.side, sideTex),
      back: make(init.back, backTex),
      plainBack: new THREE.MeshStandardMaterial({ color: init.back.color, roughness: init.back.roughness, metalness: init.back.metalness, transparent: true, opacity: init.structure.plainBack, depthWrite: false }),
      chrome: new THREE.MeshStandardMaterial({ color: '#eef2f6', roughness: 0.16, metalness: 0.92, envMap, envMapIntensity: 1.1, transparent: true, opacity: init.structure.chrome }),
    };
  }, [boardTex, sideTex, backTex, envMap]);

  const themeTargets = useMemo(() => {
    const th = getShelfTheme(themeId);
    return {
      theme: th,
      board: new THREE.Color(th.board.color),
      side: new THREE.Color(th.side.color),
      back: new THREE.Color(th.back.color),
    };
  }, [themeId]);

  const structRef = useRef<ShelfStructure>({ ...getShelfTheme(loadShelfThemePref()).structure });
  const boardMeshes = useRef<THREE.Mesh[]>([]);
  const sideMeshes = useRef<THREE.Mesh[]>([]);
  const chromeGroup = useRef<THREE.Group>(null);
  boardMeshes.current = [];
  sideMeshes.current = [];

  useFrame((_, delta) => {
    const k = 1 - Math.exp(-delta * 3.5);
    const { theme } = themeTargets;
    lerpSurface(caseMats.board, theme.board, themeTargets.board, k);
    lerpSurface(caseMats.side, theme.side, themeTargets.side, k);
    lerpSurface(caseMats.back, theme.back, themeTargets.back, k);
    caseMats.plainBack.color.copy(caseMats.back.color);

    const s = structRef.current;
    const st = theme.structure;
    s.boardScale += (st.boardScale - s.boardScale) * k;
    s.sideScale += (st.sideScale - s.sideScale) * k;
    s.chrome += (st.chrome - s.chrome) * k;
    s.plainBack += (st.plainBack - s.plainBack) * k;
    s.grain += (st.grain - s.grain) * k;
    grainUniform.current.value = s.grain;
    caseMats.plainBack.opacity = s.plainBack;
    caseMats.chrome.opacity = s.chrome;
    if (chromeGroup.current) chromeGroup.current.visible = s.chrome > 0.02;

    const half = (boardT * s.boardScale) / 2;
    for (const m of boardMeshes.current) {
      m.scale.y = s.boardScale;
      m.position.y = m.userData.anchor === 'bottom' ? m.userData.anchorY + half : m.userData.anchorY - half;
    }
    for (const m of sideMeshes.current) {
      m.scale.x = s.sideScale;
      if (m.userData.sideSign) m.position.x = m.userData.sideSign * (width / 2 - (0.18 * s.sideScale) / 2);
    }
  });

  const chromeFrame = useMemo(() => {
    const steel = getShelfTheme('steel');
    const xs = [-(width / 2 - 0.09), ...dividerXs, width / 2 - 0.09];
    const ys = rows.map((y) => y - BOOK_HEIGHT / 2 - (boardT * steel.structure.boardScale) / 2);
    ys.unshift(topY + (boardT * steel.structure.boardScale) / 2);
    return { xs, ys, frontZ: depth / 2 - 0.02 };
  }, [dividerXs, rows, topY, depth, width, boardT]);

  return (
    <group>
      <mesh position={[0, midY, -BOOK_DEPTH / 2 - 0.09]} receiveShadow material={caseMats.back}>
        <boxGeometry args={[width, height + boardT, 0.06]} />
      </mesh>
      <mesh position={[0, midY, -BOOK_DEPTH / 2 - 0.055]} material={caseMats.plainBack}>
        <planeGeometry args={[width, height + boardT]} />
      </mesh>
      {[-1, 1].map((side) => (
        <mesh
          key={side}
          ref={(m) => {
            if (m) {
              m.userData.sideSign = side;
              sideMeshes.current.push(m);
            }
          }}
          position={[side * (width / 2 - 0.09), midY + boardT / 2, -0.02]}
          castShadow
          receiveShadow
          material={caseMats.side}
        >
          <primitive object={sideGeo} attach="geometry" />
        </mesh>
      ))}
      {dividerXs.map((x) => (
        <mesh
          key={`div-${x.toFixed(3)}`}
          ref={(m) => {
            if (m) sideMeshes.current.push(m);
          }}
          position={[x, midY + boardT / 2, -0.03]}
          castShadow
          receiveShadow
          material={caseMats.side}
        >
          <primitive object={dividerGeo} attach="geometry" />
        </mesh>
      ))}
      <mesh
        ref={(m) => {
          if (m) {
            m.userData.anchor = 'bottom';
            m.userData.anchorY = topY;
            boardMeshes.current.push(m);
          }
        }}
        position={[0, topY + boardT / 2, -0.02 + BOARD_FRONT_PROTRUDE / 2]}
        castShadow
        receiveShadow
        material={caseMats.board}
      >
        <primitive object={boardGeo} attach="geometry" />
      </mesh>
      {rows.map((y, i) => (
        <mesh
          key={i}
          ref={(m) => {
            if (m) {
              m.userData.anchor = 'top';
              m.userData.anchorY = y - BOOK_HEIGHT / 2;
              boardMeshes.current.push(m);
            }
          }}
          position={[0, y - BOOK_HEIGHT / 2 - boardT / 2, -0.02 + BOARD_FRONT_PROTRUDE / 2]}
          castShadow
          receiveShadow
          material={caseMats.board}
        >
          <primitive object={boardGeo} attach="geometry" />
        </mesh>
      ))}
      <group ref={chromeGroup} visible={false}>
        {chromeFrame.ys.map((y, i) => (
          <mesh key={`ct-h-${i}`} position={[0, y, chromeFrame.frontZ]} rotation={[0, 0, Math.PI / 2]} material={caseMats.chrome}>
            <cylinderGeometry args={[0.018, 0.018, width - 0.06, 12]} />
          </mesh>
        ))}
        {chromeFrame.xs.map((x, i) => (
          <mesh key={`ct-v-${i}`} position={[x, midY + boardT / 2, chromeFrame.frontZ]} material={caseMats.chrome}>
            <cylinderGeometry args={[0.018, 0.018, height + boardT, 12]} />
          </mesh>
        ))}
        {chromeFrame.xs.flatMap((x, xi) =>
          chromeFrame.ys.map((y, yi) => (
            <mesh key={`cb-${xi}-${yi}`} position={[x, y, chromeFrame.frontZ]} material={caseMats.chrome}>
              <sphereGeometry args={[0.032, 16, 12]} />
            </mesh>
          ))
        )}
      </group>
      {slotLabels.map((label: any) => {
        const editable = !!onEditLabel && !label.isPublic && label.slotId !== null;
        if (!label.text && !editable) return null;
        return (
          <ShelfLabel
            key={label.key}
            label={label}
            y={rows[label.row + 1] - BOOK_HEIGHT / 2 - SHELF_LABEL_HEIGHT / 2}
            editable={editable}
            hidden={labelsHidden}
            onEdit={onEditLabel}
            dragDist={dragDist}
          />
        );
      })}
      {rows.map((y: number, i: number) => {
        const ceiling = i === 0 ? topY : rows[i - 1] - BOOK_HEIGHT / 2 - boardT;
        const floor = y - BOOK_HEIGHT / 2;
        return (
          <mesh key={`cavity-${i}`} position={[0, (ceiling + floor) / 2, -BOOK_DEPTH / 2 - 0.05]}>
            <planeGeometry args={[width - 0.3, ceiling - floor]} />
            <meshBasicMaterial map={cavityTex} transparent depthWrite={false} />
          </mesh>
        );
      })}
    </group>
  );
}

function ThemeLights({ themeId, caseTop, isReading }: any) {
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

  return (
    <>
      <ambientLight ref={ambientRef} intensity={init.current.ambient.intensity} color={init.current.ambient.color} />
      <spotLight
        ref={keyRef}
        position={[1.3, caseTop - 0.25, 5.4]}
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
      <pointLight ref={bounceRef} position={[0, -0.4, 4.5]} decay={0} intensity={init.current.bounce.intensity} color={init.current.bounce.color} />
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

function CameraRig({ focused, isReading, contentW, contentH, wallW, caseTop, caseBottom, dragDist, dragPointerId, openFocus, isModalOpen }: any) {
  const { camera, gl, size } = useThree();
  const zoom = useRef<number | null>(null);
  const userZoomed = useRef(false);
  const touchMode = useRef(false);
  const pan = useRef({ x: 0, y: (caseTop + caseBottom) / 2 });
  const openLean = useRef(1);
  const leanReleased = useRef(false);
  const lastPointer = useRef<{ x: number; y: number } | null>(null);
  const panSeeded = useRef(false);
  const openFocusRef = useRef(openFocus);
  openFocusRef.current = openFocus;

  const tanHalf = Math.tan((38 / 2) * (Math.PI / 180));
  const aspect = size.width / size.height;
  const wallH = caseTop - caseBottom;
  const wallMidY = (caseTop + caseBottom) / 2;

  const maxZoom = useMemo(() => {
    if (!wallW) return 8;
    const zForWidth = wallW / 2 / (tanHalf * aspect);
    const zForHeight = wallH / 2 / tanHalf;
    return Math.max(MIN_ZOOM + 0.5, Math.min(zForWidth, zForHeight));
  }, [wallW, wallH, tanHalf, aspect]);
  const maxZoomRef = useRef(maxZoom);
  maxZoomRef.current = maxZoom;

  const fitZ = useMemo(() => {
    if (!contentW) return 6;
    const zForWidth = (contentW / 2 + 0.55) / (tanHalf * aspect);
    const zForHeight = contentH / 2 / tanHalf + 0.9;
    return THREE.MathUtils.clamp(Math.max(zForWidth, zForHeight), MIN_ZOOM, maxZoom);
  }, [contentW, contentH, tanHalf, aspect, maxZoom]);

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
      const minZ = focused ? FOCUSED_MIN_ZOOM : MIN_ZOOM;
      zoom.current = THREE.MathUtils.clamp((zoom.current ?? 6) + e.deltaY * 0.005, minZ, maxZoomRef.current);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [gl, isModalOpen, focused, isReading]);

  useFrame((state, delta) => {
    if (isModalOpen || isReading) return;

    const minZ = focused ? FOCUSED_MIN_ZOOM : MIN_ZOOM;
    let z = zoom.current ?? fitZ;
    if (focused) z = Math.max(z, FOCUSED_MIN_ZOOM);

    const visHalfH = tanHalf * z;
    const visHalfW = visHalfH * aspect;
    const xMax = Math.max(0, wallW / 2 - visHalfW);
    let yMin = caseBottom + visHalfH;
    let yMax = caseTop - visHalfH;
    if (yMin > yMax) yMin = yMax = wallMidY;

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

    if (!panSeeded.current && focus && !leanReleased.current) {
      panSeeded.current = true;
      pan.current.x = focus.x * OPEN_FOCUS_BIAS;
      pan.current.y = wallMidY + (focus.y - wallMidY) * OPEN_FOCUS_BIAS;
    }

    let tx: number;
    let ty: number;
    if (touchMode.current) {
      pan.current.x = THREE.MathUtils.clamp(pan.current.x, -xMax, xMax);
      pan.current.y = THREE.MathUtils.clamp(pan.current.y, yMin, yMax);
      tx = pan.current.x;
      ty = pan.current.y;
    } else {
      const gaze = focused ? 0.18 : 1;
      const curve = (v: number) => THREE.MathUtils.lerp(v, v * v * v * v * v, zoomInGlobal);
      tx = curve(state.pointer.x) * xMax * gaze;
      ty = THREE.MathUtils.clamp(wallMidY + curve(state.pointer.y) * ((yMax - yMin) / 2) * gaze, yMin, yMax);
      if (focus && openLean.current > 0.001) {
        tx = THREE.MathUtils.lerp(tx, THREE.MathUtils.clamp(focus.x * OPEN_FOCUS_BIAS, -xMax, xMax), openLean.current);
        ty = THREE.MathUtils.lerp(ty, THREE.MathUtils.clamp(wallMidY + (focus.y - wallMidY) * OPEN_FOCUS_BIAS, yMin, yMax), openLean.current);
      }
    }

    camera.position.x += (tx - camera.position.x) * k;
    camera.position.y += (ty - camera.position.y) * k;
    camera.position.z += (z - camera.position.z) * k;
    camera.lookAt(camera.position.x, camera.position.y, 0);
  });

  return null;
}

export const BookShelf3D: React.FC<BookShelf3DProps> = ({
  books,
  shelfSlots,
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
  onSaveSlotLabel,
  onReadingStateChange,
  onProgressChange,
}) => {
  const { t } = useI18n();
  const [spineRatios, setSpineRatios] = useState<Map<string, number>>(new Map());
  const [selectedUuid, setSelectedUuid] = useState<string | null>(null);
  const [readingBook, setReadingBook] = useState<BookRecord | null>(null);
  const [parsingProgress, setParsingProgress] = useState<number | null>(null);

  const turnNextRef = useRef<(() => void) | null>(null);
  const turnPrevRef = useRef<(() => void) | null>(null);
  const jumpToPageRef = useRef<((page: number) => void) | null>(null);

  const shelfTheme = shelfThemeProp ?? loadShelfThemePref();
  const initialRoom = useRef(getShelfTheme(loadShelfThemePref()).room);
  const [editingLabel, setEditingLabel] = useState<PlacedShelfLabel | null>(null);
  const [labelDraft, setLabelDraft] = useState('');
  const [savingLabel, setSavingLabel] = useState(false);

  useEffect(() => {
    onReadingStateChange?.(!!readingBook);
  }, [readingBook, onReadingStateChange]);

  const handleEditLabel = useCallback((label: PlacedShelfLabel) => {
    if (isModalOpen || readingBook) return;
    setLabelDraft(label.text);
    setEditingLabel(label);
  }, [isModalOpen, readingBook]);

  const handleSaveLabel = useCallback(async () => {
    if (editingLabel?.slotId == null || !onSaveSlotLabel || savingLabel) return;
    setSavingLabel(true);
    const ok = await onSaveSlotLabel(editingLabel.slotId, labelDraft.trim());
    setSavingLabel(false);
    if (ok) setEditingLabel(null);
  }, [editingLabel, onSaveSlotLabel, labelDraft, savingLabel]);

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

  const layout = useMemo(() => layoutBooks(books, effectiveSpineRatios, undefined, undefined, shelfSlots), [books, effectiveSpineRatios, shelfSlots]);
  const recentUuid = useMemo(() => pickMostRecentRead(books, progressMap), [books, progressMap]);
  const { placements, slotLabels, uploadTargets, contentRows, contentCols, totalRows, totalCols, wallWidth } = layout;
  const rowCenters = useMemo(() => rowYCenters(totalRows), [totalRows]);
  const openFocus = useMemo(() => bookFocusPoint(placements, rowCenters, recentUuid), [placements, rowCenters, recentUuid]);

  const caseTop = totalRows > 0 ? rowCenters[0] + BOOK_HEIGHT / 2 + 0.18 + 0.09 : 3;
  const caseBottom = totalRows > 0 ? rowCenters[totalRows - 1] - BOOK_HEIGHT / 2 - 0.09 : -3;
  const dragDist = useRef(0);
  const draggingUuid = useRef<string | null>(null);
  const dragPointerId = useRef<number | null>(null);
  const dragWorldPos = useRef(new THREE.Vector3());
  const dragShift = useRef<{ uuids: Set<string>; amount: number } | null>(null);
  const bookByUuid = useMemo(() => new Map(books.map((b) => [b.uuid, b])), [books]);
  const publicShelfUuids = useMemo(() => new Set(layout.bays.filter((bay) => bay.isPublic).flatMap((bay) => bay.bookUuids)), [layout]);

  const handleDragEnd = useCallback((bookUuid: string, candidate: DropTarget | null) => {
    if (!candidate || !onMoveBook) return;
    onMoveBook(bookUuid, { slotId: candidate.shelfSlotId, row: candidate.rowCoord, col: candidate.colCoord }, candidate.insertIndex);
  }, [onMoveBook]);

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
          if (!isModalOpen && !readingBook && dragDist.current <= 12) setSelectedUuid(null);
        }}
      >
        <color attach="background" args={[initialRoom.current]} />
        <ThemeBackdrop room={getShelfTheme(shelfTheme).room} />
        <ThemeLights themeId={shelfTheme} caseTop={caseTop} isReading={!!readingBook} />
        <SelectionLight active={!!selectedUuid} themeId={shelfTheme} />

        {totalRows > 0 && (
          <Bookcase
            totalRows={totalRows}
            totalCols={totalCols}
            slotLabels={slotLabels}
            onEditLabel={onSaveSlotLabel && currentUserId != null ? handleEditLabel : undefined}
            labelsHidden={selectedUuid !== null || !!readingBook}
            dragDist={dragDist}
            themeId={shelfTheme}
          />
        )}

        {placements.map((p) => {
          const book = bookByUuid.get(p.uuid);
          if (!book) return null;
          if (readingBook && readingBook.uuid === book.uuid) return null;

          const y = rowCenters[p.row + 1];
          const progress = translationProgress.get(book.uuid);
          const processingProgress = progress && progress.chaptersTotal > 0 ? progress.chaptersCompleted / progress.chaptersTotal : 0;
          return (
            <BookMesh
              key={p.uuid}
              book={book}
              position={[p.x, y, 0]}
              width={p.width}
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
              draggable={currentUserId != null && book.user_id === currentUserId && !publicShelfUuids.has(book.uuid) && !readingBook}
              layout={layout}
              draggingUuid={draggingUuid}
              dragPointerId={dragPointerId}
              dragWorldPos={dragWorldPos}
              dragShift={dragShift}
              onDragEnd={handleDragEnd}
            />
          );
        })}

        {onUploadToSlot &&
          uploadTargets.map((target) => {
            const y = rowCenters[target.row + 1];
            return (
              <UploadPlaceholder
                key={`upload-${target.rowCoord}:${target.colCoord}`}
                target={target}
                y={y}
                hidden={loading || selectedUuid !== null || !!isModalOpen || !!readingBook}
                themeId={shelfTheme}
                onUpload={onUploadToSlot}
                dragDist={dragDist}
              />
            );
          })}

        <ReadingDesk3D
          active={!!readingBook}
          bookRecord={readingBook}
          onClose={handleCloseRead}
          onPageChange={handlePageProgress}
          turnNextRef={turnNextRef}
          turnPrevRef={turnPrevRef}
          jumpToPageRef={jumpToPageRef}
          themeId={shelfTheme}
        />

        <CameraRig
          focused={selectedUuid !== null}
          isReading={!!readingBook}
          contentW={contentCols * BAY_PITCH}
          contentH={contentRows * ROW_HEIGHT}
          wallW={wallWidth}
          caseTop={caseTop}
          caseBottom={caseBottom}
          dragDist={dragDist}
          dragPointerId={dragPointerId}
          openFocus={openFocus}
          isModalOpen={isModalOpen}
        />
      </Canvas>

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
            {onEdit && (
              <button
                type="button"
                style={{
                  background: 'transparent',
                  border: '1px solid rgba(43,36,26,0.3)',
                  borderRadius: '6px',
                  padding: '8px',
                  color: '#2b241a',
                  fontFamily: 'inherit',
                  fontSize: '13px',
                  fontWeight: 600,
                  cursor: 'pointer',
                  marginTop: '4px',
                }}
                onClick={() => onEdit(selectedBook.uuid)}
              >
                ✎ {t.common?.edit || 'Редагувати'}
              </button>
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
            <button className="closet3d-label-save-btn" onClick={handleSaveLabel} disabled={savingLabel}>
              {savingLabel ? (t.common?.saving || 'Збереження...') : (t.common?.save || 'Зберегти')}
            </button>
            <button className="closet3d-label-cancel-btn" onClick={() => setEditingLabel(null)} disabled={savingLabel}>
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