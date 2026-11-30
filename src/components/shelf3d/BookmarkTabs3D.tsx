// Паперові язички закладок на боковому зрізі розкритої книжки — у координатах групи книжки (сторінки в z = 0).
// Прочитане — ліворуч, попереду — праворуч; глибина в блоці сторінок — як місце закладки в книжці. Кожна закладка має
// свою смугу по висоті, тож язички не налазять один на одного й не стрибають, коли переходять з боку на бік.
// Нова закладка висувається з-під сторінок, прибрана — ховається назад (як у сцені довідки F1); сусіди, що
// переходять на іншу смугу, їдуть туди плавно.
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import { tabLaneY, tabPlacement, type Bookmark } from './bookmarks';

/** Скільки язичок виступає за зріз сторінок і скільки ховається між ними; висота (= TAB_HEIGHT_FRACTION · 1.75) */
const TAB_OUT = 0.13;
const TAB_IN = 0.05;
const TAB_H = 0.1;
/** Скільки триває висування й ховання язичка (с) */
export const TAB_SLIDE_OUT_S = 0.42;
export const TAB_SLIDE_IN_S = 0.3;

/** Наскільки язичок висунутий (0 — сховався між сторінки, 1 — висунутий), коли минула частка t його руху */
export function tabExtension(t: number): number {
  const p = Math.min(1, Math.max(0, t));
  return 1 - (1 - p) ** 3;
}

function isLight(hex: string): boolean {
  const n = parseInt(hex.slice(1), 16);
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  return 0.299 * r + 0.587 * g + 0.114 * b > 160;
}

/** Язичок: кольоровий папір із номером сторінки на видимій частині */
function makeTabCanvas(color: string, label: string, side: 'left' | 'right'): HTMLCanvasElement {
  const w = 180;
  const h = 100;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, w, h);
  const shade = ctx.createLinearGradient(0, 0, 0, h);
  shade.addColorStop(0, 'rgba(255, 255, 255, 0.24)');
  shade.addColorStop(1, 'rgba(0, 0, 0, 0.14)');
  ctx.fillStyle = shade;
  ctx.fillRect(0, 0, w, h);
  const innerW = (w * TAB_IN) / (TAB_IN + TAB_OUT);
  ctx.fillStyle = isLight(color) ? 'rgba(43, 36, 26, 0.88)' : 'rgba(255, 250, 240, 0.95)';
  ctx.font = '600 40px "Literata", Georgia, serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const cx = side === 'right' ? innerW + (w - innerW) / 2 : (w - innerW) / 2;
  ctx.fillText(label, cx, h / 2 + 2);
  return canvas;
}

interface BookmarkTabProps {
  bookmark: Bookmark;
  side: 'left' | 'right';
  position: [number, number, number];
  onJump: (page: number) => void;
  /** Висунутися з-під сторінок (закладку щойно поставили); інакше — одразу на місці */
  appear: boolean;
  /** Закладку прибрали: сховатися назад між сторінки, потім onGone */
  leaving?: boolean;
  onGone?: (id: string) => void;
}

function BookmarkTab({ bookmark, side, position, onJump, appear, leaving = false, onGone }: BookmarkTabProps) {
  const meshRef = useRef<THREE.Mesh>(null);
  const hoverRef = useRef(false);
  // t — частка руху (0…1): висування для нової закладки, ховання для прибраної; y, z — де язичок зараз (їде до
  // своєї смуги); push — під мишею
  const anim = useRef({ t: appear || leaving ? 0 : 1, y: position[1], z: position[2], side, push: 0, gone: false });
  /** Наскільки висунутий: висувається з уповільненням наприкінці, ховається — рушає одразу й м'яко зникає */
  const extensionNow = () => (leaving ? 1 - tabExtension(anim.current.t) : tabExtension(anim.current.t));
  const texture = useMemo(() => {
    const t = new THREE.CanvasTexture(makeTabCanvas(bookmark.color, String(bookmark.page + 1), side));
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 8;
    return t;
  }, [bookmark.color, bookmark.page, side]);
  useEffect(() => () => texture.dispose(), [texture]);
  useEffect(
    () => () => {
      document.body.style.cursor = '';
    },
    []
  );

  useFrame((_, delta) => {
    const mesh = meshRef.current;
    if (!mesh) return;
    const a = anim.current;
    const dt = Math.min(delta, 0.1);
    if (a.t < 1) a.t = Math.min(1, a.t + dt / (leaving ? TAB_SLIDE_IN_S : TAB_SLIDE_OUT_S));
    if (leaving && a.t === 1 && !a.gone) {
      a.gone = true;
      onGone?.(bookmark.id);
    }
    // перегорнули на інший бік — туди без ковзання (язичок переходить разом зі сторінкою)
    if (a.side !== side) {
      a.side = side;
      a.y = position[1];
      a.z = position[2];
    }
    const k = 1 - Math.exp(-dt * 12);
    a.y += (position[1] - a.y) * k;
    a.z += (position[2] - a.z) * k;
    // під мишею язичок трохи висувається, як справжній
    a.push += ((hoverRef.current && !leaving ? 0.03 : 0) - a.push) * k;
    const hidden = (1 - extensionNow()) * (TAB_OUT + 0.012);
    const dir = side === 'right' ? 1 : -1;
    mesh.position.set(position[0] + dir * (a.push - hidden), a.y, a.z);
  });

  // Перший кадр — уже на своєму місці (сховано, якщо висуватиметься), а не в нулі групи; далі позицію веде useFrame
  const initial = useRef<[number, number, number] | null>(null);
  if (!initial.current) {
    const hidden = (1 - extensionNow()) * (TAB_OUT + 0.012);
    initial.current = [position[0] + (side === 'right' ? -hidden : hidden), position[1], position[2]];
  }

  return (
    <mesh
      ref={meshRef}
      position={initial.current}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation();
        if (!leaving) onJump(bookmark.page);
      }}
      onPointerOver={(e) => {
        e.stopPropagation();
        hoverRef.current = true;
        document.body.style.cursor = 'pointer';
      }}
      onPointerOut={() => {
        hoverRef.current = false;
        document.body.style.cursor = '';
      }}
    >
      <planeGeometry args={[TAB_OUT + TAB_IN, TAB_H]} />
      <meshBasicMaterial map={texture} toneMapped={false} />
    </mesh>
  );
}

interface BookmarkTabs3DProps {
  bookmarks: Bookmark[];
  /** Лівий аркуш поточного розвороту */
  spread: number;
  total: number;
  leftBlock: number;
  rightBlock: number;
  pageWidth: number;
  pageHeight: number;
  onJump: (page: number) => void;
  /** Яка книжка відкрита: закладки, що в неї вже були, не висуваються наново */
  bookKey?: string;
}

interface Placed {
  bookmark: Bookmark;
  side: 'left' | 'right';
  position: [number, number, number];
}

export function BookmarkTabs3D({
  bookmarks,
  spread,
  total,
  leftBlock,
  rightBlock,
  pageWidth,
  pageHeight,
  onJump,
  bookKey,
}: BookmarkTabs3DProps) {
  const width = TAB_OUT + TAB_IN;
  const placed: Placed[] = bookmarks.map((b, i) => {
    const { side, depth } = tabPlacement(b.page, spread, total);
    const block = side === 'left' ? leftBlock : rightBlock;
    // між сторінками блоку: під верхньою сторінкою (depth 0) … біля палітурки (depth 1)
    const z = -0.003 - depth * Math.max(0, block - 0.008);
    // своя смуга по висоті — та сама, що й на закритій книжці на полиці (tabTipGeometry)
    const y = tabLaneY(i) * pageHeight;
    const x = side === 'right' ? pageWidth - TAB_IN + width / 2 : -pageWidth + TAB_IN - width / 2;
    return { bookmark: b, side, position: [x, y, z] };
  });

  // Закладки, що вже були, коли книжку відкрили, стоять на місці; висуваються лише щойно поставлені
  const known = useRef<{ book: string | undefined; ids: Set<string> } | null>(null);
  if (!known.current || known.current.book !== bookKey) {
    known.current = { book: bookKey, ids: new Set(bookmarks.map((b) => b.id)) };
  }
  const appearing = (id: string) => !known.current!.ids.has(id);

  // Прибрані закладки ще ховаються між сторінки — малюємо їх, доки не сховаються. Де вони стояли, знаємо з
  // попереднього рендеру (shown): ефект нижче, що його оновлює, оголошено пізніше, тож спрацьовує після цього.
  const [leaving, setLeaving] = useState<Placed[]>([]);
  const shown = useRef<{ book: string | undefined; list: Placed[] }>({ book: bookKey, list: placed });
  useEffect(() => {
    const prev = shown.current;
    if (prev.book !== bookKey) {
      setLeaving([]);
      return;
    }
    const now = new Set(bookmarks.map((b) => b.id));
    const gone = prev.list.filter((p) => !now.has(p.bookmark.id));
    if (gone.length > 0) {
      setLeaving((l) => [...l.filter((p) => !now.has(p.bookmark.id) && !gone.some((g) => g.bookmark.id === p.bookmark.id)), ...gone]);
    }
  }, [bookmarks, bookKey]);
  useEffect(() => {
    shown.current = { book: bookKey, list: placed };
  });
  const dropLeaving = useCallback((id: string) => setLeaving((l) => l.filter((p) => p.bookmark.id !== id)), []);

  return (
    <>
      {placed.map((p) => (
        <BookmarkTab
          key={p.bookmark.id}
          bookmark={p.bookmark}
          side={p.side}
          position={p.position}
          onJump={onJump}
          appear={appearing(p.bookmark.id)}
        />
      ))}
      {leaving.map((p) => (
        <BookmarkTab
          key={`leaving-${p.bookmark.id}`}
          bookmark={p.bookmark}
          side={p.side}
          position={p.position}
          onJump={onJump}
          appear={false}
          leaving
          onGone={dropLeaving}
        />
      ))}
    </>
  );
}
