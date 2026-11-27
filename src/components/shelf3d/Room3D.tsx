// Кімната навколо шафи: стіна зі шпалерами, плінтус, дерев'яна підлога й м'яка тінь шафи на них.
import React, { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { useThree } from '@react-three/fiber';
import { FLOOR_Y } from './closet';
import { CASE_BACK_Z, CASE_FRONT_Z } from './Closet3D';
import { getWallpaper, renderWallpaperTile } from './wallpapers';
import { makeFloorCanvas } from './woodTexture';

/** Товщина плінтуса: шафа впирається в нього, тож між її задньою стінкою й шпалерами лишається щілина. */
export const SKIRTING_DEPTH = 0.045;
export const SKIRTING_H = 0.3;
export const WALL_Z = CASE_BACK_Z - SKIRTING_DEPTH;
const WALL_W = 160;
const WALL_H = 48;
const FLOOR_DEPTH = 40;
/** Ширина дошки підлоги в текстурі (8 дощок на плитку) — у світових одиницях. */
const FLOOR_TILE = 4.2;
/** М'яка тінь шафи: наскільки виходить за контур і наскільки розмита (світові одиниці). */
const SHADOW_MARGIN = 0.7;
const SHADOW_BLUR = 0.28;
const SHADOW_PX_PER_UNIT = 40;

export interface RoomClosetBounds {
  left: number;
  right: number;
  top: number;
}

/**
 * Прямокутник-силует, розмитий фільтром: темний під шафою, м'яко згасає назовні. Канва в масштабі
 * світу, тож розмиття однакове за будь-якої ширини шафи. edges — з яких боків тінь видно (знизу на
 * стіні її ховає підлога, тож там розмиття не потрібне).
 */
function makeSoftShadowCanvas(wUnits: number, hUnits: number, core: { x: number; y: number; w: number; h: number }, alpha: number) {
  const scale = Math.min(SHADOW_PX_PER_UNIT, 2048 / Math.max(wUnits, hUnits));
  const c = document.createElement('canvas');
  c.width = Math.max(8, Math.round(wUnits * scale));
  c.height = Math.max(8, Math.round(hUnits * scale));
  const ctx = c.getContext('2d');
  if (!ctx) return c;
  ctx.filter = `blur(${Math.max(1, SHADOW_BLUR * scale)}px)`;
  ctx.fillStyle = `rgba(0,0,0,${alpha})`;
  ctx.fillRect(core.x * scale, core.y * scale, core.w * scale, core.h * scale);
  return c;
}

/** Текстура з канви; перемальовується, коли змінюються розміри (key), а не на кожен рендер. */
function useCanvasTexture(make: () => HTMLCanvasElement, key: string): THREE.CanvasTexture {
  const makeRef = React.useRef(make);
  makeRef.current = make;
  const tex = useMemo(() => {
    const t = new THREE.CanvasTexture(makeRef.current());
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  }, [key]);
  useEffect(() => () => tex.dispose(), [tex]);
  return tex;
}

export function Room3D({ wallpaperId, closet }: { wallpaperId: string; closet: RoomClosetBounds }) {
  const maxAniso = useThree((s) => s.gl.capabilities.getMaxAnisotropy());
  const def = getWallpaper(wallpaperId);
  const centerX = (closet.left + closet.right) / 2;

  const wallTex = useMemo(() => {
    const t = new THREE.CanvasTexture(renderWallpaperTile(def, 512));
    t.colorSpace = THREE.SRGBColorSpace;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = maxAniso;
    t.repeat.set(WALL_W / def.tile, WALL_H / def.tile);
    return t;
  }, [def, maxAniso]);
  useEffect(() => () => wallTex.dispose(), [wallTex]);

  const floorTex = useMemo(() => {
    const t = new THREE.CanvasTexture(makeFloorCanvas('ovid-room-floor'));
    t.colorSpace = THREE.SRGBColorSpace;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = maxAniso;
    t.repeat.set(WALL_W / FLOOR_TILE, FLOOR_DEPTH / FLOOR_TILE);
    return t;
  }, [maxAniso]);
  useEffect(() => () => floorTex.dispose(), [floorTex]);

  // М'яка тінь на стіні навколо шафи (жорстка тінь від прожектора лягала б широкою смугою збоку)
  const w = closet.right - closet.left;
  const h = closet.top - FLOOR_Y;
  const wallShadowW = w + SHADOW_MARGIN * 2;
  const wallShadowH = h + SHADOW_MARGIN;
  const wallShadow = useCanvasTexture(
    () => makeSoftShadowCanvas(wallShadowW, wallShadowH, { x: SHADOW_MARGIN - 0.04, y: SHADOW_MARGIN - 0.06, w: w + 0.08, h: h + 0.5 }, 0.62),
    `${wallShadowW.toFixed(3)}x${wallShadowH.toFixed(3)}`
  );
  // Тінь на підлозі під цоколем: темніше біля шафи, згасає вперед
  const depth = CASE_FRONT_Z - WALL_Z;
  const floorShadowD = depth + 0.6;
  const floorShadow = useCanvasTexture(
    () => makeSoftShadowCanvas(wallShadowW, floorShadowD, { x: SHADOW_MARGIN - 0.03, y: -0.5, w: w + 0.06, h: depth + 0.5 + 0.03 }, 0.7),
    `${wallShadowW.toFixed(3)}x${floorShadowD.toFixed(3)}`
  );

  // Стіна й підлога центруються під шафою (шафа може рости в будь-який бік), а візерунок лишається
  // прив'язаним до світу — при розтягуванні шпалери не «пливуть».
  const wallX = Math.round(centerX / def.tile) * def.tile;
  const floorX = Math.round(centerX / FLOOR_TILE) * FLOOR_TILE;

  return (
    <group>
      <mesh position={[wallX, FLOOR_Y + WALL_H / 2, WALL_Z]}>
        <planeGeometry args={[WALL_W, WALL_H]} />
        <meshStandardMaterial map={wallTex} roughness={0.93} metalness={0} />
      </mesh>
      <mesh position={[centerX, FLOOR_Y + wallShadowH / 2, WALL_Z + 0.004]} raycast={() => null} renderOrder={1}>
        <planeGeometry args={[wallShadowW, wallShadowH]} />
        <meshBasicMaterial map={wallShadow} transparent depthWrite={false} toneMapped={false} />
      </mesh>
      {/* Плінтус із заокругленим верхом */}
      <mesh position={[wallX, FLOOR_Y + SKIRTING_H / 2, WALL_Z + SKIRTING_DEPTH / 2]}>
        <boxGeometry args={[WALL_W, SKIRTING_H, SKIRTING_DEPTH]} />
        <meshStandardMaterial color={def.skirting} roughness={0.55} metalness={0} />
      </mesh>
      <mesh position={[wallX, FLOOR_Y + SKIRTING_H, WALL_Z + SKIRTING_DEPTH * 0.45]} rotation={[0, 0, Math.PI / 2]}>
        <cylinderGeometry args={[SKIRTING_DEPTH * 0.45, SKIRTING_DEPTH * 0.45, WALL_W, 12]} />
        <meshStandardMaterial color={def.skirting} roughness={0.5} metalness={0} />
      </mesh>
      <mesh position={[floorX, FLOOR_Y, WALL_Z + FLOOR_DEPTH / 2]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <planeGeometry args={[WALL_W, FLOOR_DEPTH]} />
        <meshStandardMaterial map={floorTex} roughness={0.62} metalness={0} />
      </mesh>
      <mesh
        position={[centerX, FLOOR_Y + 0.003, WALL_Z + floorShadowD / 2]}
        rotation={[-Math.PI / 2, 0, 0]}
        raycast={() => null}
        renderOrder={1}
      >
        <planeGeometry args={[wallShadowW, floorShadowD]} />
        <meshBasicMaterial map={floorShadow} transparent depthWrite={false} toneMapped={false} />
      </mesh>
    </group>
  );
}
