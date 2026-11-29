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
import type { PageHighlight } from './bookSearch';
import { parseFullEpub, LAYOUT_VERSION } from './useBookPages';
import { CONTACT_SHADOW_OPACITY, getContactShadowTexture } from './contactShadow';
import { isPdfBuffer } from '../../utils/fileFormat';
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
}

const DRAG_START_PX_MOUSE = 6;
const DRAG_START_PX_TOUCH = 10;
const CLOTH_FALLBACK = '#3a3026';
const RIBBON_RED = '#a63d2b';
const MIN_ZOOM = 2.5;
const FOCUSED_MIN_ZOOM = 4.4;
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
  const lastCandidate = useRef<ClosetDropTarget | null>(null);
  const lastShiftKey = useRef<string | null>(null);
  const justDragged = useRef(false);

  const handlePointerDown = useCallback((e: ThreeEvent<PointerEvent>) => {
    if (isModalOpen || !draggable || processing) return;
    if (dragPointerId.current !== null) return;
    e.stopPropagation();
    (e.target as Element).setPointerCapture?.(e.pointerId);
    dragStart.current = { x: e.clientX, y: e.clientY, pointerId: e.pointerId, moved: false };
    dragPointerId.current = e.pointerId;
    // Затиснути книжку, не рухаючи мишу, — перегородка поруч із нею (рух скасовує й перетворюється на перетягування)
    onHoldStart?.(e, 'add-divider', { row, x: e.point.x });
  }, [draggable, processing, dragPointerId, isModalOpen, onHoldStart, row]);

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
}

function CameraRig({ focused, isReading, bounds, content, openFocus, isModalOpen, frozen }: CameraRigProps) {
  const { camera, gl, size } = useThree();
  const zoom = useRef<number | null>(null);
  const userZoomed = useRef(false);
  const openLean = useRef(1);
  const leanReleased = useRef(false);
  const lastPointer = useRef<{ x: number; y: number } | null>(null);
  const openFocusRef = useRef(openFocus);
  openFocusRef.current = openFocus;
  const frozenRef = useRef(frozen);
  frozenRef.current = frozen;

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
      zoom.current = THREE.MathUtils.clamp((zoom.current ?? 6) + e.deltaY * 0.005 * Math.max(1, (zoom.current ?? 6) / 8), minZ, maxZoomRef.current);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [gl, isModalOpen, focused, isReading]);

  useFrame((state, delta) => {
    if (isModalOpen || isReading || frozenRef.current) return;

    const minZ = focused ? FOCUSED_MIN_ZOOM : MIN_ZOOM;
    let z = THREE.MathUtils.clamp(zoom.current ?? fitZ, minZ, maxZoomRef.current);
    if (focused) z = Math.max(z, FOCUSED_MIN_ZOOM);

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
}) => {
  const { t } = useI18n();
  const [spineRatios, setSpineRatios] = useState<Map<string, number>>(new Map());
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
  }, [readingBook?.uuid]);

  const openSearch = useCallback(() => {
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

  // Док читання сам ховається через 10 с; ↓ ховає одразу, ↑ чи клавіші інструмента (Ctrl+F) показують знову
  const {
    visible: dockVisible,
    show: showDock,
    hide: hideDock,
    setHeld: setDockHeld,
  } = useAutoHide(!!readingBook, READING_DOCK_AUTOHIDE_MS, readingBook?.uuid);

  // Клавіші, поки читаємо (Ctrl+F — у будь-якій розкладці). Набране в полі пошуку сюди не доходить.
  useEffect(() => {
    if (!readingBook) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.code === 'KeyF') {
        e.preventDefault();
        showDock();
        openSearch();
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        showDock();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        hideDock();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [readingBook, openSearch, showDock, hideDock]);

  // Esc при відкритому пошуку закриває пошук, а не книжку: ловимо раніше за обробники столу й полиці
  useEffect(() => {
    if (!searchOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopImmediatePropagation();
      closeSearch();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [searchOpen, closeSearch]);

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
            />
          );
        })}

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
          highlights={searchHighlights}
          searchJumpRef={searchJumpRef}
          obstacleRef={searchPanelRef}
        />

        <CameraRig
          focused={selectedUuid !== null}
          isReading={!!readingBook}
          bounds={{ left: savedLayout.outerLeft, right: savedLayout.outerRight, top: savedLayout.caseTop }}
          content={savedLayout.content}
          openFocus={openFocus}
          isModalOpen={isModalOpen}
          frozen={editing.stretchEdge !== null}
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
        <ReadingDock onSearch={openSearch} hidden={!dockVisible} onHoldChange={setDockHeld} />
      )}
      {readingBook && searchOpen && (
        <BookSearchPanel
          pages={readingBook.parsedPages ?? []}
          query={searchQuery}
          onQueryChange={setSearchQuery}
          onJump={handleSearchJump}
          onHighlights={setSearchHighlights}
          onClose={closeSearch}
          focusToken={searchFocus}
          panelRef={searchPanelRef}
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