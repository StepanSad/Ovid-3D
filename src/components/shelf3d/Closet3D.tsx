// Шафа з широкими полицями: корпус, полиці, перегородки, латунні таблички секцій і невидимі зони,
// за які шафу розтягують (бічні стінки, кришка) та прибирають перегородки. Геометрія — з closet.ts.
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { useFrame, useThree, type ThreeEvent } from '@react-three/fiber';
import { BOOK_DEPTH, BOOK_HEIGHT, ROW_HEIGHT } from './layout';
import {
  BOARD_T,
  FLOOR_Y,
  HEADROOM,
  PARTITION_T,
  PLINTH_H,
  SIDE_T,
  capUnderY,
  rowClearHeight,
  rowFloorY,
  type ClosetLayout,
  type ClosetPlaque,
} from './closet';
import { makeCavityShadeCanvas, makeNeutralPanelCanvas, makeNeutralWoodCanvas, seededRandom } from './woodTexture';
import { getShelfTheme, loadShelfThemePref, type ShelfStructure, type ShelfSurface } from './shelfThemes';
import { makeBoxWorldUV } from './boxUV';
import type { HoldKind } from './holdGesture';

/** Глибина корпусу. */
export const CASE_DEPTH = BOOK_DEPTH + 0.3;
/** Центр корпусу по z (як і в колишній шафі). */
export const CASE_Z = -0.02;
/** Передня площина корпусу: по ній ловимо розтягування. */
export const CASE_FRONT_Z = CASE_Z + CASE_DEPTH / 2;
/** Задня межа корпусу: за нею плінтус і стіна. */
export const CASE_BACK_Z = CASE_Z - CASE_DEPTH / 2;
/** Дошки трохи виступають уперед відносно стінок, інакше їхні передні грані «б'ються» (z-fighting). */
const BOARD_FRONT_PROTRUDE = 0.012;
/** Кришка глибша за полиці: по 1 см спереду й ззаду. */
const CAP_EXTRA_DEPTH = 0.02;
/** Радіус хромованих трубок рами («сталь»). */
const CHROME_R = 0.018;
const PLAQUE_H = 0.086;
const PLAQUE_FONT_PX = 60;

export interface HoldPayload {
  row?: number;
  x?: number;
  dividerId?: number;
  grab?: { x: number; y: number };
}

export type HoldStart = (e: ThreeEvent<PointerEvent>, kind: HoldKind, payload: HoldPayload) => void;
export type HoverKind = (kind: HoldKind | null, e?: ThreeEvent<PointerEvent>) => void;

const studioEnvCache = new WeakMap<THREE.WebGLRenderer, THREE.Texture>();
/** Студійне оточення для відблисків (одне на рендерер: його ділять шафа й книжки). */
export function getStudioEnvMap(gl: THREE.WebGLRenderer): THREE.Texture {
  let tex = studioEnvCache.get(gl);
  if (!tex) {
    const pmrem = new THREE.PMREMGenerator(gl);
    tex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();
    studioEnvCache.set(gl, tex);
  }
  return tex;
}

function lerpSurface(mat: THREE.MeshStandardMaterial, target: ShelfSurface, targetColor: THREE.Color, k: number) {
  mat.color.lerp(targetColor, k);
  mat.roughness += (target.roughness - mat.roughness) * k;
  mat.metalness += (target.metalness - mat.metalness) * k;
}

function useWoodTexture(kind: 'boards' | 'sides' | 'back'): THREE.CanvasTexture {
  const maxAniso = useThree((st) => st.gl.capabilities.getMaxAnisotropy());
  const tex = useMemo(() => {
    const canvas = kind === 'back' ? makeNeutralPanelCanvas('ovid-back') : makeNeutralWoodCanvas(kind === 'boards' ? 'ovid-boards' : 'ovid-sides');
    const t = new THREE.CanvasTexture(canvas);
    t.colorSpace = THREE.SRGBColorSpace;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = maxAniso;
    return t;
  }, [kind, maxAniso]);
  useEffect(() => () => tex.dispose(), [tex]);
  return tex;
}

/** Курсор над зоною; повертаємо звичайний, коли миша йде геть або зона зникає. */
function useHoverCursor(active: boolean, cursor: string) {
  useEffect(() => {
    if (!active) return;
    document.body.style.cursor = cursor;
    return () => {
      document.body.style.cursor = '';
    };
  }, [active, cursor]);
}

interface BookcaseProps {
  layout: ClosetLayout;
  themeId: string;
  /** Шафу можна змінювати (не читаємо, немає модалки й вибраної книжки). */
  interactive: boolean;
  onHoldStart: HoldStart;
  onHoverKind: HoverKind;
  /** Активне розтягування: підсвічуємо край, який тягнуть. */
  stretchEdge: 'left' | 'right' | 'top' | null;
}

export function Bookcase({ layout, themeId, interactive, onHoldStart, onHoverKind, stretchEdge }: BookcaseProps) {
  const { left: L, right: R, rows } = layout;
  const width = R - L + 2 * SIDE_T;
  const cx = (L + R) / 2;
  const bottomY = FLOOR_Y + PLINTH_H; // низ нижньої дошки
  const capUnder = capUnderY(rows);
  const sideH = capUnder + BOARD_T - FLOOR_Y;
  // Задня стінка: низ — у цоколі, верх — на 1 см у кришці, бо тонша кришка «сталі» (3,2 см) інакше
  // лишала над собою смужку задньої стінки
  const backBottom = bottomY - BOARD_T / 2;
  const backH = capUnder + 0.01 - backBottom;
  const backY = backBottom + backH / 2;

  const boardTex = useWoodTexture('boards');
  const sideTex = useWoodTexture('sides');
  const backTex = useWoodTexture('back');
  useEffect(() => {
    backTex.repeat.set(width / 3.2, backH / 3.2);
  }, [backTex, width, backH]);

  // Геометрія з UV у світових одиницях (boxUV.ts): текстура повторюється, а не розтягується з шафою
  const boardGeo = useMemo(() => makeBoxWorldUV(R - L + 0.04, BOARD_T, CASE_DEPTH + BOARD_FRONT_PROTRUDE), [L, R]);
  const capGeo = useMemo(() => makeBoxWorldUV(width + 0.03, BOARD_T, CASE_DEPTH + BOARD_FRONT_PROTRUDE + CAP_EXTRA_DEPTH), [width]);
  const sideGeo = useMemo(() => makeBoxWorldUV(SIDE_T, sideH, CASE_DEPTH, { vertical: true }), [sideH]);
  const plinthGeo = useMemo(() => makeBoxWorldUV(Math.max(0.1, width - 0.1), PLINTH_H, CASE_DEPTH - 0.1), [width]);
  const partitionGeos = useMemo(() => {
    const map = new Map<number, THREE.BufferGeometry>();
    for (const p of layout.partitions) {
      const key = Math.round(p.height * 1000);
      if (!map.has(key)) map.set(key, makeBoxWorldUV(PARTITION_T, p.height, CASE_DEPTH - 0.06, { vertical: true }));
    }
    return map;
  }, [layout.partitions]);
  useEffect(() => () => boardGeo.dispose(), [boardGeo]);
  useEffect(() => () => capGeo.dispose(), [capGeo]);
  useEffect(() => () => sideGeo.dispose(), [sideGeo]);
  useEffect(() => () => plinthGeo.dispose(), [plinthGeo]);
  useEffect(() => () => partitionGeos.forEach((g) => g.dispose()), [partitionGeos]);
  const cavityTex = useMemo(() => new THREE.CanvasTexture(makeCavityShadeCanvas()), []);
  useEffect(() => () => cavityTex.dispose(), [cavityTex]);

  const initialTheme = useRef(getShelfTheme(loadShelfThemePref()));
  const grainUniform = useRef({ value: initialTheme.current.structure.grain });
  const gl = useThree((s) => s.gl);
  const envMap = useMemo(() => getStudioEnvMap(gl), [gl]);

  const caseMats = useMemo(() => {
    const init = initialTheme.current;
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
      plainBack: new THREE.MeshStandardMaterial({
        color: init.back.color,
        roughness: init.back.roughness,
        metalness: init.back.metalness,
        transparent: true,
        opacity: init.structure.plainBack,
        depthWrite: false,
      }),
      chrome: new THREE.MeshStandardMaterial({
        color: '#eef2f6',
        roughness: 0.16,
        metalness: 0.92,
        envMap,
        envMapIntensity: 1.1,
        transparent: true,
        opacity: init.structure.chrome,
      }),
    };
  }, [boardTex, sideTex, backTex, envMap]);
  useEffect(() => () => Object.values(caseMats).forEach((m) => m.dispose()), [caseMats]);

  const themeTargets = useMemo(() => {
    const th = getShelfTheme(themeId);
    return { theme: th, board: new THREE.Color(th.board.color), side: new THREE.Color(th.side.color), back: new THREE.Color(th.back.color) };
  }, [themeId]);

  const structRef = useRef<ShelfStructure>({ ...initialTheme.current.structure });
  const boardMeshes = useRef<THREE.Mesh[]>([]);
  const sideMeshes = useRef<THREE.Mesh[]>([]);
  // Деталі на всю зовнішню ширину (кришка, задня стінка, цоколь): тоншають разом зі стінками
  const outerMeshes = useRef<THREE.Mesh[]>([]);
  const cavityMeshes = useRef<THREE.Mesh[]>([]);
  const chromeGroup = useRef<THREE.Group>(null);
  boardMeshes.current = [];
  sideMeshes.current = [];
  outerMeshes.current = [];
  cavityMeshes.current = [];
  const fitOuter = (base: number, extra: number) => (m: THREE.Mesh | null) => {
    if (m) {
      m.userData.fitOuter = { base, extra };
      outerMeshes.current.push(m);
    }
  };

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

    const half = (BOARD_T * s.boardScale) / 2;
    for (const m of boardMeshes.current) {
      m.scale.y = s.boardScale;
      m.position.y = m.userData.anchor === 'bottom' ? m.userData.anchorY + half : m.userData.anchorY - half;
    }
    // Внутрішня грань стінки лишається на місці (там стоять книжки), тоншає вона назовні; верх — на 3 мм
    // нижче верху кришки, хоч яка вона товста (урівень грані «б'ються» — видно згори)
    const sideT = SIDE_T * s.sideScale;
    const sideHNow = capUnder + BOARD_T * s.boardScale - 0.003 - FLOOR_Y;
    for (const m of sideMeshes.current) {
      m.scale.x = s.sideScale;
      if (m.userData.sideSign) {
        m.position.x = m.userData.sideSign < 0 ? L - sideT / 2 : R + sideT / 2;
        m.scale.y = sideHNow / sideH;
        m.position.y = FLOOR_Y + sideHNow / 2;
      }
    }
    // Кришка, задня стінка й цоколь не виступають за тонші стінки
    const outerW = R - L + 2 * sideT;
    for (const m of outerMeshes.current) {
      const { base, extra } = m.userData.fitOuter;
      m.scale.x = Math.max(0.1, outerW + extra) / base;
    }
    // Тінь у ниші доходить до самої дошки над нею (тонка дошка інакше лишала світлу смужку)
    for (const m of cavityMeshes.current) {
      const r = m.userData.row as number;
      const h = r < rows - 1 ? ROW_HEIGHT - BOARD_T * s.boardScale : BOOK_HEIGHT + HEADROOM;
      m.scale.y = h / m.userData.baseH;
      m.position.y = rowFloorY(r) + h / 2;
    }
  });

  // Хромована рама видна лише в темі «сталь», тож будується під її тонкі стінки й дошки: стійки — по
  // осях стінок, поперечки — від стійки до стійки, нічого не стирчить назовні. Вісь трубок — на передній
  // площині корпусу (як у старій шафі): трубка виступає на 6 мм перед гранню дошки й на CHROME_R перед
  // стінкою. Глибше вона ховається в тонких дошках і стінках, і видно лише кульки. Кришка глибша за
  // полиці, тож її поперечка з кульками висунута ще на стільки ж.
  const chromeFrame = useMemo(() => {
    const steel = getShelfTheme('steel').structure;
    const t = BOARD_T * steel.boardScale;
    const sideT = SIDE_T * steel.sideScale;
    const frontZ = CASE_FRONT_Z;
    const rails = layout.rowCenters.map((_, r) => ({ y: rowFloorY(r) - t / 2, z: frontZ }));
    rails.push({ y: capUnder + t / 2, z: frontZ + CAP_EXTRA_DEPTH / 2 });
    return {
      xs: [L - sideT / 2, R + sideT / 2],
      rails,
      frontZ,
      railLength: R - L + sideT,
      postY: (bottomY + capUnder + t) / 2,
      postLength: capUnder + t - bottomY,
    };
  }, [layout.rowCenters, capUnder, L, R, bottomY]);

  // Розтягування: підсвічуємо зону, за яку тягнуть
  const [hover, setHover] = useState<HoldKind | null>(null);
  useEffect(() => {
    if (!interactive) setHover(null);
  }, [interactive]);
  // Один курсор на все: під час розтягування — стрілки краю (навіть коли миша вже далеко від зони),
  // інакше — за зоною під мишею
  const cursor = stretchEdge
    ? stretchEdge === 'top'
      ? 'ns-resize'
      : 'ew-resize'
    : !interactive || !hover
      ? ''
      : hover === 'stretch-top'
        ? 'ns-resize'
        : hover === 'remove-divider'
          ? 'pointer'
          : 'ew-resize';
  useHoverCursor(cursor !== '', cursor);

  const zoneHandlers = (kind: HoldKind, payload: (e: ThreeEvent<PointerEvent>) => HoldPayload) => ({
    onPointerDown: (e: ThreeEvent<PointerEvent>) => {
      if (!interactive || e.button !== 0) return;
      e.stopPropagation();
      onHoldStart(e, kind, payload(e));
    },
    onPointerOver: (e: ThreeEvent<PointerEvent>) => {
      if (!interactive) return;
      e.stopPropagation();
      setHover(kind);
      onHoverKind(kind, e);
    },
    onPointerMove: (e: ThreeEvent<PointerEvent>) => {
      if (!interactive) return;
      onHoverKind(kind, e);
    },
    onPointerOut: () => {
      setHover((h) => (h === kind ? null : h));
      onHoverKind(null);
    },
  });
  const grab = (e: ThreeEvent<PointerEvent>): HoldPayload => ({ grab: { x: e.point.x, y: e.point.y } });
  const zoneZ = CASE_FRONT_Z + 0.03;
  const glowColor = getShelfTheme(themeId).ghost;
  // Зовнішня грань стінок у поточній темі (у «сталі» стінки тонші)
  const glowSideT = SIDE_T * getShelfTheme(themeId).structure.sideScale;

  return (
    <group>
      {/* Задня стінка */}
      <mesh ref={fitOuter(width, 0)} position={[cx, backY, -BOOK_DEPTH / 2 - 0.09]} receiveShadow material={caseMats.back}>
        <boxGeometry args={[width, backH, 0.06]} />
      </mesh>
      <mesh ref={fitOuter(width, 0)} position={[cx, backY, -BOOK_DEPTH / 2 - 0.055]} material={caseMats.plainBack}>
        <planeGeometry args={[width, backH]} />
      </mesh>

      {/* Бічні стінки — від підлоги до кришки */}
      {[-1, 1].map((sign) => (
        <mesh
          key={sign}
          ref={(m) => {
            if (m) {
              m.userData.sideSign = sign;
              sideMeshes.current.push(m);
            }
          }}
          position={[sign < 0 ? L - SIDE_T / 2 : R + SIDE_T / 2, FLOOR_Y + sideH / 2, CASE_Z]}
          castShadow
          receiveShadow
          material={caseMats.side}
          geometry={sideGeo}
        />
      ))}

      {/* Цоколь */}
      <mesh
        ref={fitOuter(Math.max(0.1, width - 0.1), -0.1)}
        position={[cx, FLOOR_Y + PLINTH_H / 2, CASE_Z - 0.03]}
        receiveShadow
        material={caseMats.side}
        geometry={plinthGeo}
      />

      {/* Кришка */}
      <mesh
        ref={(m) => {
          if (m) {
            m.userData.anchor = 'bottom';
            m.userData.anchorY = capUnder;
            boardMeshes.current.push(m);
            fitOuter(width + 0.03, 0.03)(m);
          }
        }}
        position={[cx, capUnder + BOARD_T / 2, CASE_Z + BOARD_FRONT_PROTRUDE / 2]}
        castShadow
        receiveShadow
        material={caseMats.board}
        geometry={capGeo}
      />

      {/* Полиці: суцільна дошка під кожним рядом */}
      {layout.rowCenters.map((_, r) => (
        <mesh
          key={`board-${r}`}
          ref={(m) => {
            if (m) {
              m.userData.anchor = 'top';
              m.userData.anchorY = rowFloorY(r);
              boardMeshes.current.push(m);
            }
          }}
          position={[cx, rowFloorY(r) - BOARD_T / 2, CASE_Z + BOARD_FRONT_PROTRUDE / 2]}
          castShadow
          receiveShadow
          material={caseMats.board}
          geometry={boardGeo}
        />
      ))}

      {/* Перегородки */}
      {layout.partitions.map((p) => (
        <mesh
          key={`part-${p.id}`}
          ref={(m) => {
            if (m) sideMeshes.current.push(m);
          }}
          position={[p.x, p.y, CASE_Z - 0.03]}
          castShadow
          receiveShadow
          material={caseMats.side}
          geometry={partitionGeos.get(Math.round(p.height * 1000))}
        />
      ))}

      {/* Хромована рама (тема «сталь») */}
      <group ref={chromeGroup} visible={false}>
        {chromeFrame.rails.map((rail, i) => (
          <mesh key={`ct-h-${i}`} position={[cx, rail.y, rail.z]} rotation={[0, 0, Math.PI / 2]} material={caseMats.chrome}>
            <cylinderGeometry args={[CHROME_R, CHROME_R, chromeFrame.railLength, 12]} />
          </mesh>
        ))}
        {chromeFrame.xs.map((x, i) => (
          <mesh key={`ct-v-${i}`} position={[x, chromeFrame.postY, chromeFrame.frontZ]} material={caseMats.chrome}>
            <cylinderGeometry args={[CHROME_R, CHROME_R, chromeFrame.postLength, 12]} />
          </mesh>
        ))}
        {layout.partitions.map((p) => (
          <mesh key={`ct-p-${p.id}`} position={[p.x, p.y, chromeFrame.frontZ]} material={caseMats.chrome}>
            <cylinderGeometry args={[0.014, 0.014, p.height, 10]} />
          </mesh>
        ))}
        {chromeFrame.xs.flatMap((x, xi) =>
          chromeFrame.rails.map((rail, yi) => (
            <mesh key={`cb-${xi}-${yi}`} position={[x, rail.y, rail.z]} material={caseMats.chrome}>
              <sphereGeometry args={[0.032, 16, 12]} />
            </mesh>
          ))
        )}
      </group>

      {/* Тінь усередині ниш */}
      {/* Тінь усередині ниш: на всю ширину між стінками (краї ховаються в стінках), висота — у useFrame */}
      {layout.rowCenters.map((_, r) => {
        const clear = rowClearHeight(r, rows);
        return (
          <mesh
            key={`cavity-${r}`}
            ref={(m) => {
              if (m) {
                m.userData.row = r;
                m.userData.baseH = clear;
                cavityMeshes.current.push(m);
              }
            }}
            position={[cx, rowFloorY(r) + clear / 2, -BOOK_DEPTH / 2 - 0.05]}
            raycast={() => null}
          >
            <planeGeometry args={[Math.max(0.1, R - L + 0.04), clear]} />
            <meshBasicMaterial map={cavityTex} transparent depthWrite={false} />
          </mesh>
        );
      })}

      {/* Зони для затиснення: бічні стінки й кришка (розтягування), перегородки (прибрати) */}
      {interactive && (
        <group>
          <mesh position={[L - SIDE_T / 2 - 0.06, (FLOOR_Y + capUnder + BOARD_T) / 2, zoneZ]} {...zoneHandlers('stretch-left', grab)}>
            <planeGeometry args={[SIDE_T + 0.32, sideH]} />
            <meshBasicMaterial transparent opacity={0} depthWrite={false} />
          </mesh>
          <mesh position={[R + SIDE_T / 2 + 0.06, (FLOOR_Y + capUnder + BOARD_T) / 2, zoneZ]} {...zoneHandlers('stretch-right', grab)}>
            <planeGeometry args={[SIDE_T + 0.32, sideH]} />
            <meshBasicMaterial transparent opacity={0} depthWrite={false} />
          </mesh>
          <mesh position={[cx, capUnder + BOARD_T / 2 + 0.08, zoneZ]} {...zoneHandlers('stretch-top', grab)}>
            <planeGeometry args={[R - L, BOARD_T + 0.26]} />
            <meshBasicMaterial transparent opacity={0} depthWrite={false} />
          </mesh>
          {layout.partitions.map((p) => (
            <mesh key={`zone-${p.id}`} position={[p.x, p.y, zoneZ]} {...zoneHandlers('remove-divider', () => ({ dividerId: p.id, row: p.row }))}>
              <planeGeometry args={[PARTITION_T + 0.1, p.height]} />
              <meshBasicMaterial transparent opacity={0} depthWrite={false} />
            </mesh>
          ))}
        </group>
      )}

      {/* Підсвітка краю, який тягнуть */}
      {stretchEdge && (
        <mesh
          raycast={() => null}
          position={
            stretchEdge === 'top'
              ? [cx, capUnder + BOARD_T + 0.012, CASE_FRONT_Z + 0.02]
              : [stretchEdge === 'left' ? L - glowSideT : R + glowSideT, (FLOOR_Y + capUnder + BOARD_T) / 2, CASE_FRONT_Z + 0.02]
          }
        >
          <planeGeometry args={stretchEdge === 'top' ? [R - L + 2 * glowSideT, 0.024] : [0.024, sideH]} />
          <meshBasicMaterial color={glowColor} transparent opacity={0.85} depthWrite={false} toneMapped={false} />
        </mesh>
      )}
    </group>
  );
}

/** Латунна табличка з карткою. Порожня — лише «+» (видно, коли наводиш мишу). */
export function makePlaqueCanvas(text: string, maxWidthPx: number): { canvas: HTMLCanvasElement; aspect: number } {
  const h = 120;
  const font = (px: number) => `600 ${px}px Literata, Georgia, 'Times New Roman', serif`;
  const measure = document.createElement('canvas').getContext('2d');
  let fontPx = PLAQUE_FONT_PX;
  const label = text || '+';
  let textW = 60;
  if (measure) {
    measure.font = font(fontPx);
    textW = measure.measureText(label).width;
    const room = maxWidthPx - 110;
    if (textW > room && room > 40) {
      fontPx = Math.max(30, Math.floor((fontPx * room) / textW));
      measure.font = font(fontPx);
      textW = measure.measureText(label).width;
    }
  }
  const w = Math.max(text ? 300 : 150, Math.min(maxWidthPx, Math.ceil(textW) + 110));
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  if (!ctx) return { canvas: c, aspect: w / h };

  // Латунна рамка з фаскою
  const brass = ctx.createLinearGradient(0, 0, 0, h);
  brass.addColorStop(0, '#e6cd92');
  brass.addColorStop(0.18, '#c9a465');
  brass.addColorStop(0.55, '#a07a3e');
  brass.addColorStop(0.85, '#7c5a28');
  brass.addColorStop(1, '#5e4219');
  ctx.fillStyle = brass;
  const r = 14;
  ctx.beginPath();
  ctx.moveTo(r, 0);
  ctx.arcTo(w, 0, w, h, r);
  ctx.arcTo(w, h, 0, h, r);
  ctx.arcTo(0, h, 0, 0, r);
  ctx.arcTo(0, 0, w, 0, r);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,240,200,0.55)';
  ctx.lineWidth = 2;
  ctx.stroke();
  // Гвинтики
  for (const x of [20, w - 20]) {
    const g = ctx.createRadialGradient(x - 2, h / 2 - 2, 1, x, h / 2, 8);
    g.addColorStop(0, '#fff1c8');
    g.addColorStop(1, '#6b4c1f');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, h / 2, 7, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(60,40,10,0.7)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(x - 5, h / 2);
    ctx.lineTo(x + 5, h / 2);
    ctx.stroke();
  }
  // Картка
  const cardX = 38;
  const cardY = 16;
  const cardW = w - 76;
  const cardH = h - 32;
  ctx.fillStyle = text ? '#f3ead6' : 'rgba(243,234,214,0.82)';
  ctx.fillRect(cardX, cardY, cardW, cardH);
  ctx.strokeStyle = 'rgba(70,50,20,0.55)';
  ctx.lineWidth = 2;
  ctx.strokeRect(cardX, cardY, cardW, cardH);
  const noise = seededRandom(`plaque-${text}`);
  ctx.globalAlpha = 0.08;
  for (let i = 0; i < 500; i++) {
    const v = 110 + Math.floor(noise() * 90);
    ctx.fillStyle = `rgb(${v},${v - 6},${v - 18})`;
    ctx.fillRect(cardX + noise() * cardW, cardY + noise() * cardH, 1, 1);
  }
  ctx.globalAlpha = 1;
  ctx.fillStyle = text ? '#2a2117' : '#8a7a5c';
  ctx.font = font(fontPx);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, w / 2, h / 2 + 3);
  return { canvas: c, aspect: w / h };
}

interface PlaqueProps {
  plaque: ClosetPlaque;
  editable: boolean;
  onEdit: (plaque: ClosetPlaque) => void;
  isClickBlocked: () => boolean;
}

export function ShelfPlaque({ plaque, editable, onEdit, isClickBlocked }: PlaqueProps) {
  const [hovered, setHovered] = useState(false);
  const materialRef = useRef<THREE.MeshBasicMaterial>(null);
  const isEmpty = !plaque.text;
  const pxPerUnit = 120 / PLAQUE_H;
  const art = useMemo(() => {
    const { canvas, aspect } = makePlaqueCanvas(plaque.text, Math.max(150, Math.floor(plaque.maxWidth * pxPerUnit)));
    const t = new THREE.CanvasTexture(canvas);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 8;
    return { texture: t, width: PLAQUE_H * aspect };
  }, [plaque.text, plaque.maxWidth, pxPerUnit]);
  useEffect(() => () => art.texture.dispose(), [art]);
  useEffect(() => {
    if (!editable) setHovered(false);
  }, [editable]);
  useHoverCursor(editable && hovered, 'pointer');

  useFrame((_, delta) => {
    const m = materialRef.current;
    if (!m) return;
    const target = isEmpty ? (hovered && editable ? 0.92 : 0) : hovered && editable ? 0.85 : 1;
    m.opacity += (target - m.opacity) * (1 - Math.exp(-delta * 10));
    m.visible = m.opacity > 0.01;
  });

  const onClick = useCallback(
    (e: ThreeEvent<MouseEvent>) => {
      if (!editable) return;
      e.stopPropagation();
      if (isClickBlocked()) return;
      onEdit(plaque);
    },
    [editable, onEdit, plaque, isClickBlocked]
  );

  // Перед хромованою трубкою «сталі» (її передній край — на CHROME_R перед корпусом), інакше табличка
  // з нею в одній площині; у дерев'яних темах — на 1 см перед гранню дошки
  const z = CASE_FRONT_Z + CHROME_R + 0.004;
  return (
    <group>
      <mesh position={[plaque.x, plaque.y, z]} renderOrder={5} raycast={() => null}>
        <planeGeometry args={[art.width, PLAQUE_H]} />
        <meshBasicMaterial ref={materialRef} map={art.texture} transparent opacity={isEmpty ? 0 : 1} depthWrite={false} toneMapped={false} />
      </mesh>
      {editable && (
        <mesh
          position={[plaque.x, plaque.y, z + 0.004]}
          onClick={onClick}
          onPointerOver={(e) => {
            e.stopPropagation();
            setHovered(true);
          }}
          onPointerOut={() => setHovered(false)}
        >
          {/* Порожню табличку можна знайти, навівши на край полиці під секцією */}
          <planeGeometry args={[isEmpty ? Math.max(art.width, Math.min(plaque.maxWidth, 1.4)) : art.width * 1.08, PLAQUE_H * 1.6]} />
          <meshBasicMaterial transparent opacity={0} depthWrite={false} />
        </mesh>
      )}
    </group>
  );
}
