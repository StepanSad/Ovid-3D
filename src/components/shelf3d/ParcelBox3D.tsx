/**
 * Посилка з книжками в 3D: картонна коробка в лівій колонці (під накладною). Книжка (копія — на полиці вона
 * лишається) летить у коробку дугою й лягає стосом обкладинкою догори, своєю справжньою товщиною — забагато книжок
 * стирчать над краєм. «Завершити»: якщо стос уміщається — клапани закриваються, скотч, марка, ярлик «Кому». Якщо ні —
 * клапани впираються в книжки (колізія, parcelMotion.flapBlock), двічі тиснуть і відступають; знизу підіймається
 * більша коробка, книжки перелітають у неї по одній (згори стосу), мала їде геть — і вже більша закривається.
 * «Надіслати» — штемпель гасить марку, коробка їде. При отриманні коробка (розміру посилки) приїжджає закритою, скотч
 * зривається, клапани відкриваються — книжки вилітають на полицю (їх веде сама полиця: BookMesh стартує з anchorRef).
 *
 * Коробка прив'язана до камери (як книжка в руках): стоїть на тому самому місці кадру, хоч би як наближали шафу,
 * і завжди перед шафою; щокадру міряє свої справжні межі на екрані й лягає рівно в колонку.
 */
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { createPortal, useFrame, useThree } from '@react-three/fiber';
import {
  BOX,
  BOX_SIZES,
  BOX_YAW,
  ENTER_S,
  FLAP_OPEN,
  FLIGHT_S,
  GONE_S,
  JAM_S,
  OPEN_POSE,
  SEALED_POSE,
  SEAL_S,
  SEND_S,
  SWAP,
  UNPACK_S,
  arc,
  biggerBox,
  boxLights,
  clamp01,
  columnScale,
  easeIn,
  easeInOut,
  easeOut,
  flapBlock,
  flapSizes,
  frameShift,
  hop,
  hopApex,
  jamPose,
  openFlapTop,
  sealPose,
  sendMotion,
  stackFits,
  stackLayout,
  stackRoom,
  stackYaw,
  swapPlaces,
  swapTimes,
  unpackPose,
  type BoxPose,
  type BoxSize,
  type ParcelStage,
} from './parcelMotion';
import { drawAddressLabel, makeBoxPrintCanvas, makeCardboardCanvas, makePostmarkCanvas, PARCEL_COLORS } from './parcelArt';
import { bookFootprint } from './parcelBook';
import { DEFAULT_STAMP_ID, stampById, stampCanvas, type StampLabels, type StampTexts } from './parcelStamps';

const DEFAULT_LABELS: StampLabels = {
  airmail: 'AIR MAIL',
  fragile: 'FRAGILE',
  up: 'THIS WAY UP',
  care: 'HANDLE WITH CARE',
  kg: 'kg',
  kotoposhta: 'catpost',
};
import {
  ADDRESS_LABEL,
  STAMP_LIFT,
  STAMP_STEP,
  clampOnFace,
  facePoint,
  faceYaw,
  hitFace,
  postmarkPlace,
  stampAt,
  type FaceHit,
  type PlacedStamp,
} from './stampPlacement';
import { getShelfTheme, type ShelfLights } from './shelfThemes';
import { screenRect } from '../../uiScale';

/**
 * Курсор режиму марок — спільний із полицею (вона ловить мишу над кадром): де миша (clientX/Y), що в руці,
 * чи знімаємо марки. Коробка пише в over, чи курсор над гранню, куди можна ліпити: тоді марку «в руці» показує
 * вона (прозорою, там, де ляже), а полиця ховає свою.
 */
export interface StampCursor {
  x: number;
  y: number;
  inside: boolean;
  held: { id: string; rot: number } | null;
  removing: boolean;
  over: boolean;
  /** Під курсором наліплена марка (її можна взяти чи зняти) — коробка пише, полиця міняє курсор */
  hot: boolean;
}

/** Що коробка вміє сказати полиці в режимі марок (на клік): куди влучає курсор і яка марка під ним */
export interface StampApi {
  hit: (clientX: number, clientY: number) => FaceHit | null;
  stampAt: (clientX: number, clientY: number) => number;
  /** Розмір основної коробки — щоб марка не вилізла за грань */
  size: () => BoxSize;
}

const stampSize = (id: string): readonly [number, number] => (stampById(id) ?? stampById(DEFAULT_STAMP_ID)!).size;

export interface ParcelBoxTexts {
  /** «КОМУ:» на ярлику */
  to: string;
  /** Напис на марці й штемпелі */
  post: string;
  /** Номінал марки */
  value: string;
  /** Друк на боці коробки */
  brand: string;
  fragile: string;
  /** Дата на штемпелі */
  date: string;
}

interface ParcelBox3DProps {
  stage: ParcelStage;
  /** Книжки в коробці, в порядку, як клали */
  items: string[];
  /** Сітка книжки на полиці — її копія летить у коробку */
  getBookMesh: (uuid: string) => THREE.Mesh | null;
  addressee: string;
  texts: ParcelBoxTexts;
  /** Розмір коробки на початку (BOX_SIZES): для отримання — за товщиною книжок посилки */
  startSize?: number;
  /** Світова точка над коробкою — звідти вилітають книжки при отриманні */
  anchorRef?: React.MutableRefObject<THREE.Vector3 | null>;
  /** Анімацію етапу закінчено (seal, send, arrive, unpack, gone) */
  onStageDone?: (stage: ParcelStage) => void;
  /** Стос не влазить — беремо більшу коробку (розмір у BOX_SIZES): накладна пише про це, а полиця пам'ятає розмір */
  onBigger?: (size: number) => void;
  /** Накладна: коробка стає під нею, у тій самій колонці */
  columnRef?: React.RefObject<HTMLElement | null>;
  /** Док полиці: коробка не заходить під нього */
  dockRef?: React.RefObject<HTMLElement | null>;
  /** Наліплені марки (на закритій коробці); звична — серед них, поки її не зняли */
  stamps?: readonly PlacedStamp[];
  /** Написи наліпок (мова програми): «АВІА», «КРИХКЕ», «ВЕРХ», «ОБЕРЕЖНО» */
  labels?: StampLabels;
  /** Режим марок: коробка велика посередині кадру (праворуч від альбому, що стоїть на місці накладної) */
  stampMode?: boolean;
  stampCursor?: React.MutableRefObject<StampCursor>;
  stampApi?: React.MutableRefObject<StampApi | null>;
  /** Світло кімнати (тема шафи) — коробка в своєму шарі освітлена так само, як кімната, лише стало */
  roomLights?: ShelfLights;
  /** Обертання закритої коробки (Q/E), у чвертях оберту: 1 — праворуч на 90°, −1 — ліворуч */
  turn?: number;
}

/** Частка прожектора кімнати, що діставала коробку перед шафою (край конуса) */
const ROOM_KEY_SHARE = 0.6;

/** У режимі марок коробка може бути втричі більшою за звичайну й займати таку частку вільного місця */
const STAMP_MAX_FIT = 3;
const STAMP_FILL = 0.74;
/** Нахил у режимі марок: прямо на перед (там ліплять), але видно й правий бік */
const STAMP_TILT = new THREE.Euler(0.2, 0.36, 0, 'YXZ');

/**
 * Шар коробки: своя сцена й своя камера, малюються поверх шафи. Камера стоїть на місці й дивиться прямо — коробка
 * на OV_DIST перед нею; поле зору — як у камери шафи, тож коробка має той самий вигляд, що й раніше за звичайного
 * віддалення (масштаб 1 — колишній «повний розмір»).
 */
const OV_FOV = 38;
const OV_DIST = 8;
/**
 * Де коробка перед своєю камерою (тангенси кутів ліворуч і вниз). Так вона стояла перед камерою шафи за звичайного
 * віддалення, ліворуч і нижче середини кадру, — і перспектива дає звичний вигляд. Тепер цей кут сталий; у режимі
 * марок коробка плавно стає посередині (прямо на перед).
 */
const OV_TAN_X = -0.4223;
const OV_TAN_Y = -0.1805;
/** Звідки (площина z у світі шафи) отримані книжки вилітають на полицю — трохи перед шафою, на промені до коробки */
const ARRIVAL_Z = 1.2;
/** Нахил коробки до камери: видно верх (клапани), перед і лівий бік (на нього теж можна ліпити марки) */
const TILT = new THREE.Euler(0.42, BOX_YAW, 0.02, 'YXZ');
const T = BOX.wall;
/** Менше місця між накладною й доком (px) — коробку не показуємо (лише накладна), щоб не стискати її в цятку */
const MIN_COLUMN_PX = 64;
/**
 * Порядок прозорого на гранях: ярлик, марки (пізніша — вище), штемпель, марка «в руці». Сам three.js сортує прозоре
 * за відстанню до центрів, а штемпель і марка «в руці» глибину не пишуть — тож без порядку вони ховались під ярлик.
 */
const RENDER_LABEL = 1;
const RENDER_STAMPS = 2;
const RENDER_POSTMARK = 40;
const RENDER_PREVIEW = 50;

/** Кути відкритої коробки (дно й кінчики відхилених клапанів) у її власних координатах: за ними міряємо, скільки
 *  вона справді займає на екрані (перспектива біля краю кадру робить її ширшою, ніж на око) */
function openBoxCorners(size: BoxSize): THREE.Vector3[] {
  const { w: W, h: H, d: D } = size;
  const out = Math.sin(FLAP_OPEN - Math.PI / 2) * (D / 2);
  const up = H + Math.cos(FLAP_OPEN - Math.PI / 2) * (D / 2);
  const pts: [number, number, number][] = [];
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      pts.push([(sx * W) / 2, 0, (sz * D) / 2]);
      pts.push([sx * (W / 2 + out), up, (sz * D) / 2]);
      pts.push([(sx * W) / 2, up, sz * (D / 2 + out)]);
    }
  }
  return pts.map(([x, y, z]) => new THREE.Vector3(x, y, z));
}

/** Кути закритої коробки (у режимі марок клапани закриті — міряємо саму коробку) */
function closedBoxCorners(size: BoxSize): THREE.Vector3[] {
  const pts: THREE.Vector3[] = [];
  for (const sx of [-1, 1]) for (const sy of [0, size.h + T]) for (const sz of [-1, 1]) pts.push(new THREE.Vector3((sx * size.w) / 2, sy, (sz * size.d) / 2));
  return pts;
}

const STAGE_S: Record<ParcelStage, number> = { pack: ENTER_S, seal: 0, address: 0, send: SEND_S, arrive: ENTER_S, unpack: UNPACK_S, gone: GONE_S };

type Slot = 0 | 1;

interface Flight {
  obj: THREE.Mesh;
  t: number;
  /** Скільки ще чекати, перш ніж полетіти (перекладання по одній) */
  delay: number;
  dur: number;
  from: { p: THREE.Vector3; q: THREE.Quaternion; s: THREE.Vector3 };
  /** Летить назад на полицю (вийняли з коробки) */
  back: boolean;
  landed: boolean;
  /** Уже лежала в коробці, коли її показали знову: першого кадру — одразу на своє місце в стосі */
  snap: boolean;
  /** Перелітає зі старої коробки в нову: угору над клапанами й згори вниз (hop), а не дугою навпростець */
  hop: boolean;
  /** У якій коробці лежить (чи до якої летить) */
  home: Slot;
  thickness: number;
  halfLength: number;
  halfDepth: number;
}

interface CartonHandle {
  group: THREE.Group | null;
  inside: THREE.Group | null;
  front: THREE.Group | null;
  back: THREE.Group | null;
  left: THREE.Group | null;
  right: THREE.Group | null;
  tape: THREE.Group | null;
  /** Наліплені марки, за порядком (пізніша — вище) */
  stamps: (StampSlot | null)[];
  /** Марка «в руці» над гранню (режим марок) */
  previewGroup: THREE.Group | null;
  preview: THREE.Mesh | null;
  postmark: THREE.Mesh | null;
  label: THREE.Mesh | null;
}

interface StampSlot {
  mesh: THREE.Mesh;
  mat: THREE.MeshStandardMaterial;
}

/** Світло однієї коробки: ключова лампа й ліва, у групі, що повторює рух коробки */
interface LightRig {
  group: THREE.Group | null;
  key: THREE.PointLight | null;
  fill: THREE.PointLight | null;
}

const emptyHandle = (): CartonHandle => ({
  group: null,
  inside: null,
  front: null,
  back: null,
  left: null,
  right: null,
  tape: null,
  stamps: [],
  previewGroup: null,
  preview: null,
  postmark: null,
  label: null,
});

type Mats = ReturnType<typeof makeMaterials>['mats'];

function canvasTexture(c: HTMLCanvasElement): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

function makeMaterials(texts: ParcelBoxTexts) {
  const labelCanvas = document.createElement('canvas');
  labelCanvas.width = 620;
  labelCanvas.height = 300;
  const tex = {
    outside: canvasTexture(makeCardboardCanvas(512, 256, 7)),
    inside: canvasTexture(makeCardboardCanvas(512, 256, 19, true)),
    postmark: canvasTexture(makePostmarkCanvas(texts.post, texts.date)),
    label: canvasTexture(labelCanvas),
  };
  const outside = new THREE.MeshStandardMaterial({ map: tex.outside, roughness: 0.93 });
  const insideMat = new THREE.MeshStandardMaterial({ map: tex.inside, roughness: 0.96, color: '#d8c3a6' });
  const mats = {
    outside,
    inside: insideMat,
    tape: new THREE.MeshStandardMaterial({ color: PARCEL_COLORS.tape, roughness: 0.32, metalness: 0.02, transparent: true, opacity: 0.9 }),
    // марка «в руці»: прозора, там, де ляже (малюнок — тієї марки, що в руці)
    preview: new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.7, depthWrite: false, toneMapped: false }),
    postmark: new THREE.MeshBasicMaterial({ map: tex.postmark, transparent: true, depthWrite: false, opacity: 0, toneMapped: false }),
    label: new THREE.MeshStandardMaterial({ map: tex.label, roughness: 0.86, transparent: true }),
    // стінки: зовні — картон, всередині — світліший (правий бік із друком — у кожної коробки свій, під її розмір)
    frontWall: [outside, outside, outside, outside, outside, insideMat],
    backWall: [outside, outside, outside, outside, insideMat, outside],
    leftWall: [insideMat, outside, outside, outside, outside, outside],
  };
  return { tex, mats, labelCanvas };
}

function lerpPose(a: BoxPose, b: BoxPose, k: number): BoxPose {
  const l = (x: number, y: number) => x + (y - x) * k;
  return {
    shortFlaps: l(a.shortFlaps, b.shortFlaps),
    longFlaps: l(a.longFlaps, b.longFlaps),
    tape: l(a.tape, b.tape),
    stamp: l(a.stamp, b.stamp),
    label: l(a.label, b.label),
    postmark: l(a.postmark, b.postmark),
  };
}

/** Наліплена марка: площина на грані (у її системі z — назовні), повернута на rot */
function StampPlane({
  placed,
  size,
  index,
  texture,
  onSlot,
}: {
  placed: PlacedStamp;
  size: BoxSize;
  index: number;
  texture: THREE.Texture;
  onSlot: (i: number, slot: StampSlot | null) => void;
}) {
  const [w, h] = stampSize(placed.id);
  const mat = useMemo(() => new THREE.MeshStandardMaterial({ map: texture, roughness: 0.8, transparent: true, alphaTest: 0.02 }), [texture]);
  useEffect(() => () => mat.dispose(), [mat]);
  return (
    <group position={facePoint(size, placed.face, placed.u, placed.v, STAMP_LIFT + index * STAMP_STEP)} rotation={[0, faceYaw(placed.face), 0]}>
      <mesh
        ref={(m) => onSlot(index, m ? { mesh: m, mat } : null)}
        material={mat}
        rotation={[0, 0, placed.rot]}
        renderOrder={RENDER_STAMPS + index}
        visible={false}
        raycast={() => null}
      >
        <planeGeometry args={[w, h]} />
      </mesh>
    </group>
  );
}

/** Одна картонна коробка заданого розміру: дно, стінки, клапани на петлях, скотч, ярлик, марки, штемпель, стос */
function Carton({
  size,
  mats,
  handle,
  brand,
  fragile,
  stamps,
  texOf,
}: {
  size: BoxSize;
  mats: Mats;
  handle: CartonHandle;
  brand: string;
  fragile: string;
  stamps: readonly PlacedStamp[];
  texOf: (id: string) => THREE.Texture;
}) {
  const { w: W, h: H, d: D } = size;
  const onSlot = useCallback(
    (i: number, slot: StampSlot | null) => {
      handle.stamps[i] = slot;
    },
    [handle]
  );
  useLayoutEffect(() => {
    handle.stamps.length = stamps.length;
  });
  // штемпель — на першій марці
  const pm = postmarkPlace(size, stamps);
  // клапани без граней, що збігаються з іншими (шов посередині, торці всередині боків) — див. flapSizes
  const flaps = useMemo(() => flapSizes({ w: W, h: H, d: D }), [W, H, D]);
  const longDepth = flaps.long[2];
  const flapGeoLong = useMemo(() => new THREE.BoxGeometry(...flaps.long), [flaps]);
  const flapGeoShort = useMemo(() => new THREE.BoxGeometry(...flaps.short), [flaps]);
  useEffect(
    () => () => {
      flapGeoLong.dispose();
      flapGeoShort.dispose();
    },
    [flapGeoLong, flapGeoShort]
  );
  // правий бік із друком: полотно в пропорціях саме цього боку (D × H), напис — у смузі посередині, не розтягнутий
  const side = useMemo(() => {
    const map = canvasTexture(makeBoxPrintCanvas(brand, fragile, 512, Math.round((512 * H) / D)));
    const print = new THREE.MeshStandardMaterial({ map, roughness: 0.92 });
    return { map, print, wall: [print, mats.inside, mats.outside, mats.outside, mats.outside, mats.outside] };
  }, [brand, fragile, H, D, mats]);
  useEffect(
    () => () => {
      side.map.dispose();
      side.print.dispose();
    },
    [side]
  );
  return (
    <group
      ref={(g) => {
        handle.group = g;
      }}
      visible={false}
    >
      <mesh position={[0, T / 2, 0]} material={mats.inside} raycast={() => null}>
        <boxGeometry args={[W - T * 2, T, D - T * 2]} />
      </mesh>
      <mesh position={[0, H / 2, D / 2 - T / 2]} material={mats.frontWall} raycast={() => null}>
        <boxGeometry args={[W, H, T]} />
      </mesh>
      <mesh position={[0, H / 2, -D / 2 + T / 2]} material={mats.backWall} raycast={() => null}>
        <boxGeometry args={[W, H, T]} />
      </mesh>
      <mesh position={[-W / 2 + T / 2, H / 2, 0]} material={mats.leftWall} raycast={() => null}>
        <boxGeometry args={[T, H, D - T * 2]} />
      </mesh>
      <mesh position={[W / 2 - T / 2, H / 2, 0]} material={side.wall} raycast={() => null}>
        <boxGeometry args={[T, H, D - T * 2]} />
      </mesh>
      {/* клапани на петлях: короткі нижче, довгі лягають поверх */}
      <group
        ref={(g) => {
          handle.left = g;
        }}
        position={[-W / 2 + T / 2, H - T, 0]}
      >
        <mesh geometry={flapGeoShort} material={mats.outside} position={[D / 4, 0, 0]} raycast={() => null} />
      </group>
      <group
        ref={(g) => {
          handle.right = g;
        }}
        position={[W / 2 - T / 2, H - T, 0]}
      >
        <mesh geometry={flapGeoShort} material={mats.outside} position={[-D / 4, 0, 0]} raycast={() => null} />
      </group>
      <group
        ref={(g) => {
          handle.front = g;
        }}
        position={[0, H, D / 2 - T / 2]}
      >
        <mesh geometry={flapGeoLong} material={mats.outside} position={[0, 0, -longDepth / 2]} raycast={() => null} />
      </group>
      <group
        ref={(g) => {
          handle.back = g;
        }}
        position={[0, H, -D / 2 + T / 2]}
      >
        <mesh geometry={flapGeoLong} material={mats.outside} position={[0, 0, longDepth / 2]} raycast={() => null} />
      </group>
      {/* скотч уздовж шва: росте зліва направо */}
      <group
        ref={(g) => {
          handle.tape = g;
        }}
        position={[-W / 2 - 0.03, H + T / 2 + 0.002, 0]}
        visible={false}
      >
        <mesh material={mats.tape} position={[(W + 0.06) / 2, 0, 0]} raycast={() => null}>
          <boxGeometry args={[W + 0.06, 0.003, 0.13]} />
        </mesh>
      </group>
      {/* ярлик «Кому», марка й штемпель на передній стінці */}
      <mesh
        ref={(m) => {
          handle.label = m;
        }}
        material={mats.label}
        renderOrder={RENDER_LABEL}
        position={[-W / 2 + ADDRESS_LABEL.x, H * 0.5, D / 2 + 0.003]}
        rotation={[0, 0, ADDRESS_LABEL.rot]}
        visible={false}
        raycast={() => null}
      >
        <planeGeometry args={[ADDRESS_LABEL.w, ADDRESS_LABEL.h]} />
      </mesh>
      {stamps.map((s, i) => (
        <StampPlane key={i} placed={s} size={size} index={i} texture={texOf(s.id)} onSlot={onSlot} />
      ))}
      <group position={facePoint(size, pm.face, pm.u, pm.v, STAMP_LIFT + (stamps.length + 1) * STAMP_STEP)} rotation={[0, faceYaw(pm.face), 0]}>
        <mesh
          ref={(m) => {
            handle.postmark = m;
          }}
          material={mats.postmark}
          renderOrder={RENDER_POSTMARK}
          rotation={[0, 0, 0.12]}
          visible={false}
          raycast={() => null}
        >
          <planeGeometry args={[0.36, 0.2]} />
        </mesh>
      </group>
      <group
        ref={(g) => {
          handle.previewGroup = g;
        }}
        visible={false}
      >
        <mesh
          ref={(m) => {
            handle.preview = m;
          }}
          material={mats.preview}
          renderOrder={RENDER_PREVIEW}
          raycast={() => null}
        >
          <planeGeometry args={[1, 1]} />
        </mesh>
      </group>
      {/* стос книжок */}
      <group
        ref={(g) => {
          handle.inside = g;
        }}
      />
    </group>
  );
}

/** Клапани, скотч, марка, штемпель, ярлик — за виглядом pose */
function applyPose(h: CartonHandle, size: BoxSize, p: BoxPose, mats: Mats) {
  if (h.front) h.front.rotation.x = (1 - p.longFlaps) * FLAP_OPEN;
  if (h.back) h.back.rotation.x = -(1 - p.longFlaps) * FLAP_OPEN;
  if (h.left) h.left.rotation.z = (1 - p.shortFlaps) * FLAP_OPEN;
  if (h.right) h.right.rotation.z = -(1 - p.shortFlaps) * FLAP_OPEN;
  if (h.tape) {
    h.tape.visible = p.tape > 0.002;
    h.tape.scale.x = Math.max(0.002, p.tape);
  }
  // марки ляпають на коробку: більші й над нею — і лягають (z — уздовж нормалі грані)
  for (const s of h.stamps) {
    if (!s) continue;
    s.mesh.visible = p.stamp > 0.002;
    s.mesh.scale.setScalar(1 + (1 - p.stamp) * 0.9);
    s.mesh.position.z = (1 - p.stamp) * 0.3;
    s.mat.opacity = p.stamp;
    s.mat.color.setHex(0xffffff);
  }
  if (h.postmark) {
    h.postmark.visible = p.postmark > 0.002;
    h.postmark.scale.setScalar(1 + (1 - p.postmark) * 0.5);
    mats.postmark.opacity = p.postmark * 0.92;
  }
  if (h.label) {
    h.label.visible = p.label > 0.002;
    h.label.position.y = size.h * 0.5 + (1 - p.label) * 0.06;
    mats.label.opacity = p.label;
  }
}

export function ParcelBox3D({
  stage,
  items,
  getBookMesh,
  addressee,
  texts,
  startSize = 0,
  anchorRef,
  onStageDone,
  onBigger,
  columnRef,
  dockRef,
  stamps: stampsProp,
  labels = DEFAULT_LABELS,
  stampMode = false,
  stampCursor,
  stampApi,
  roomLights = getShelfTheme(null).lights,
  turn = 0,
}: ParcelBox3DProps) {
  const root = useRef<THREE.Group>(null);
  const { camera, gl } = useThree();
  // ── шар коробки: своя сцена й камера; сцену шафи й шар малюємо самі (шар — поверх, із чистою глибиною) ──
  const overlayScene = useMemo(() => new THREE.Scene(), []);
  const overlayCam = useMemo(() => {
    const c = new THREE.PerspectiveCamera(OV_FOV, 1, 0.1, 100);
    c.updateMatrixWorld();
    return c;
  }, []);
  useFrame((state) => {
    const r = state.gl;
    r.autoClear = true;
    r.render(state.scene, state.camera);
    r.autoClear = false;
    r.clearDepth();
    r.render(overlayScene, overlayCam);
    r.autoClear = true;
  }, 1);
  /** Світ шафи → шар коробки: той самий вигляд на екрані (місце, розмір, поворот до глядача) на глибині коробки */
  const shelfToBox = useMemo(() => {
    const t = new THREE.Vector3();
    const iq = new THREE.Quaternion();
    return (src: THREE.Object3D, p: THREE.Vector3, q: THREE.Quaternion, s: THREE.Vector3) => {
      const cam = camera as THREE.PerspectiveCamera;
      src.updateWorldMatrix(true, false);
      src.matrixWorld.decompose(p, q, s);
      const depth = Math.max(0.05, -t.copy(p).applyMatrix4(cam.matrixWorldInverse).z);
      t.copy(p).project(cam);
      t.z = 0.5;
      t.unproject(overlayCam);
      p.copy(t).multiplyScalar(-OV_DIST / Math.min(-1e-6, t.z));
      s.multiplyScalar((OV_DIST * Math.tan((overlayCam.fov * Math.PI) / 360)) / (depth * Math.tan((cam.fov * Math.PI) / 360)));
      q.premultiply(iq.copy(cam.quaternion).invert());
    };
  }, [camera, overlayCam]);
  /** Своє світло кожної з двох коробок: під час перекладання і стара, і нова освітлені однаково */
  const rigs = useRef<[LightRig, LightRig]>([
    { group: null, key: null, fill: null },
    { group: null, key: null, fill: null },
  ]);
  const handles = useMemo<[CartonHandle, CartonHandle]>(() => [emptyHandle(), emptyHandle()], []);
  /** Розміри обох коробок (індекси в BOX_SIZES): основна й запасна (більша, коли стос не влазить) */
  const first = Math.min(BOX_SIZES.length - 1, Math.max(0, Math.round(startSize)));
  const [sizes, setSizes] = useState<[number, number]>([first, first]);
  const sizesRef = useRef(sizes);
  sizesRef.current = sizes;
  /** Котра з двох — основна */
  const mainRef = useRef<Slot>(0);
  /** Стоси по коробках: uuid у порядку знизу догори */
  const stacks = useRef<[string[], string[]]>([[], []]);

  // ── текстури й матеріали ──
  const art = useMemo(() => makeMaterials(texts), [texts]);
  useEffect(
    () => () => {
      Object.values(art.tex).forEach((t) => t.dispose());
      const m = art.mats;
      [m.outside, m.inside, m.tape, m.preview, m.postmark, m.label].forEach((x) => x.dispose());
    },
    [art]
  );

  // ── марки: малюнки (кожна марка — одна текстура), наліплені, режим марок ──
  const stampTexts = useMemo<StampTexts>(() => ({ post: texts.post, value: texts.value, ...labels }), [texts.post, texts.value, labels]);
  const stampTextures = useMemo(() => new Map<string, THREE.CanvasTexture>(), [stampTexts]);
  useEffect(
    () => () => {
      stampTextures.forEach((t) => t.dispose());
      stampTextures.clear();
    },
    [stampTextures]
  );
  const texOf = useCallback(
    (id: string) => {
      let t = stampTextures.get(id);
      if (!t) {
        t = canvasTexture(stampCanvas(id, stampTexts, true));
        // марки бачимо навскіс: найкраща анізотропія тримає дрібні написи чіткими
        t.anisotropy = gl.capabilities.getMaxAnisotropy();
        stampTextures.set(id, t);
      }
      return t;
    },
    [stampTextures, stampTexts, gl]
  );
  // без списку — як було завжди: одна звична марка на звичному місці
  const stamps = useMemo<readonly PlacedStamp[]>(() => stampsProp ?? [{ id: DEFAULT_STAMP_ID, face: 'front', u: 0.86, v: 0.56, rot: -0.07 }], [stampsProp]);
  const stampsRef = useRef(stamps);
  stampsRef.current = stamps;
  /** Щойно наліплена марка трохи «втискається» в картон */
  const pressed = useRef<{ index: number; t: number } | null>(null);
  const prevCount = useRef(stamps.length);
  useEffect(() => {
    if (stampMode && stamps.length > prevCount.current) pressed.current = { index: stamps.length - 1, t: 0 };
    prevCount.current = stamps.length;
  }, [stamps, stampMode]);
  /** 0 — звичайне місце в колонці, 1 — режим марок (плавно між ними) */
  const stampBlend = useRef(stampMode ? 1 : 0);
  const stampModeRef = useRef(stampMode);
  stampModeRef.current = stampMode;

  // куди влучає курсор: промінь із камери в систему основної коробки → грань (перед чи правий бік) і місце на ній
  const rayTools = useMemo(
    () => ({ raycaster: new THREE.Raycaster(), ndc: new THREE.Vector2(), inv: new THREE.Matrix4(), o: new THREE.Vector3(), d: new THREE.Vector3() }),
    []
  );
  const hitAt = useCallback(
    (clientX: number, clientY: number): FaceHit | null => {
      const g = handles[mainRef.current].group;
      if (!g || !g.visible || !root.current?.visible) return null;
      const rect = gl.domElement.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return null;
      const R = rayTools;
      R.ndc.set(((clientX - rect.left) / rect.width) * 2 - 1, -(((clientY - rect.top) / rect.height) * 2 - 1));
      R.raycaster.setFromCamera(R.ndc, overlayCam);
      R.inv.copy(g.matrixWorld).invert();
      R.o.copy(R.raycaster.ray.origin).applyMatrix4(R.inv);
      R.d.copy(R.raycaster.ray.direction).transformDirection(R.inv);
      return hitFace(BOX_SIZES[sizesRef.current[mainRef.current]], [R.o.x, R.o.y, R.o.z], [R.d.x, R.d.y, R.d.z]);
    },
    [overlayCam, gl, rayTools, handles]
  );
  useEffect(() => {
    if (!stampApi) return;
    stampApi.current = {
      hit: hitAt,
      stampAt: (x, y) => {
        const h = hitAt(x, y);
        return h ? stampAt(BOX_SIZES[sizesRef.current[mainRef.current]], stampsRef.current, h.face, h.u, h.v, stampSize) : -1;
      },
      size: () => BOX_SIZES[sizesRef.current[mainRef.current]],
    };
    return () => {
      stampApi.current = null;
    };
  }, [stampApi, hitAt]);

  // ім'я на ярлику — поки його вписують
  useEffect(() => {
    drawAddressLabel(art.labelCanvas, texts.to, addressee);
    art.tex.label.needsUpdate = true;
  }, [art, addressee, texts.to]);

  // ── етапи ──
  const stageRef = useRef({ stage, t: 0, fired: false });
  const pose = useRef<BoxPose>(stage === 'pack' ? { ...OPEN_POSE } : { ...SEALED_POSE, postmark: stage === 'arrive' || stage === 'unpack' ? 1 : 0 });
  const entered = useRef(false);
  /** Пакування в кілька кроків: перевірка → (не влазить → більша коробка) → закрити */
  const seal = useRef<{ phase: 'start' | 'jam' | 'swap' | 'close'; t: number; block: { long: number; short: number } }>({
    phase: 'start',
    t: 0,
    block: { long: 1, short: 1 },
  });
  useEffect(() => {
    stageRef.current = { stage, t: 0, fired: false };
    if (stage === 'seal') seal.current = { phase: 'start', t: 0, block: { long: 1, short: 1 } };
  }, [stage]);

  // ── книжки: політ у коробку, стос, політ назад ──
  const flights = useRef(new Map<string, Flight>());
  const firstItems = useRef(true);
  useEffect(() => {
    const rootG = root.current;
    const main = mainRef.current;
    const insideG = handles[main].inside;
    if (!rootG || !insideG) return;
    const wanted = new Set(items);
    for (const uuid of items) {
      if (flights.current.has(uuid)) {
        const f = flights.current.get(uuid)!;
        if (f.back) {
          // передумали виймати — знову в коробку
          f.back = false;
          f.t = 0;
          f.home = main;
          stacks.current[main].push(uuid);
          f.from = { p: f.obj.getWorldPosition(new THREE.Vector3()), q: f.obj.getWorldQuaternion(new THREE.Quaternion()), s: f.obj.getWorldScale(new THREE.Vector3()) };
        }
        continue;
      }
      const src = getBookMesh(uuid);
      if (!src) continue;
      const obj = src.clone();
      obj.castShadow = false;
      obj.receiveShadow = false;
      obj.raycast = () => {};
      // починає там, де її видно на полиці (світ шафи → шар коробки: те саме місце й розмір на екрані)
      const p = new THREE.Vector3();
      const q = new THREE.Quaternion();
      const s = new THREE.Vector3();
      shelfToBox(src, p, q, s);
      // справжня товщина й розмір — з меж вершин (parameters у RoundedBoxGeometry брешуть: 1×1×1)
      const fp = bookFootprint(obj.geometry as THREE.BufferGeometry);
      // те, що вже лежало в коробці (коробку показали знову), — одразу на місці, без польоту
      const landed = firstItems.current;
      if (landed) insideG.add(obj);
      else {
        rootG.add(obj);
        obj.position.copy(p);
        obj.quaternion.copy(q);
        obj.scale.copy(s);
      }
      stacks.current[main].push(uuid);
      flights.current.set(uuid, {
        obj,
        t: 0,
        delay: 0,
        dur: FLIGHT_S,
        from: { p, q, s },
        back: false,
        landed,
        snap: landed,
        hop: false,
        home: main,
        thickness: fp.thickness,
        halfLength: fp.halfLength,
        halfDepth: fp.halfDepth,
      });
    }
    for (const [uuid, f] of Array.from(flights.current)) {
      if (wanted.has(uuid) || f.back) continue;
      f.back = true;
      f.landed = false;
      f.t = 0;
      f.delay = 0;
      f.dur = FLIGHT_S;
      stacks.current[f.home] = stacks.current[f.home].filter((u) => u !== uuid);
      rootG.attach(f.obj);
      f.from = { p: f.obj.position.clone(), q: f.obj.quaternion.clone(), s: f.obj.scale.clone() };
    }
    firstItems.current = false;
  }, [items, getBookMesh, handles]);

  // Прибирання — усе разом: копії книжок, стоси й «перший показ». Ефекти бувають перезапущені без розмонтування
  // (Fast Refresh, StrictMode): тоді книжки, що вже лежали в коробці, знову стають на свої місця — без польоту
  // й без другого запису в стосі (інакше стос «пам'ятав» книжку двічі, і вона опинялась на кришці).
  useEffect(
    () => () => {
      for (const f of Array.from(flights.current.values())) f.obj.removeFromParent();
      flights.current.clear();
      stacks.current = [[], []];
      firstItems.current = true;
    },
    []
  );

  /** Масштаб коробки в її шарі (−1 — ще не міряли) */
  const boxScale = useRef(-1);
  /** Обертання (Q/E): ціль у чвертях і поточний кут */
  const turnRef = useRef(turn);
  turnRef.current = turn;
  const turnAngle = useRef(turn * (Math.PI / 2));
  const corners = useMemo(() => BOX_SIZES.map(openBoxCorners), []);
  const closedCorners = useMemo(() => BOX_SIZES.map(closedBoxCorners), []);
  const restM = useMemo(() => new THREE.Matrix4(), []);

  const scratch = useMemo(
    () => ({
      v: new THREE.Vector3(),
      v2: new THREE.Vector3(),
      q: new THREE.Quaternion(),
      tilt: new THREE.Quaternion().setFromEuler(TILT),
      tiltStamp: new THREE.Quaternion().setFromEuler(STAMP_TILT),
      tiltNow: new THREE.Quaternion(),
      turnQ: new THREE.Quaternion(),
      yAxis: new THREE.Vector3(0, 1, 0),
      wig: new THREE.Quaternion(),
      zAxis: new THREE.Vector3(0, 0, 1),
      slotQ: new THREE.Quaternion(),
      e: new THREE.Euler(),
      s: new THREE.Vector3(),
    }),
    []
  );

  useFrame((state, delta) => {
    const main = mainRef.current;
    const spare = (1 - main) as Slot;
    const mainH = handles[main];
    const spareH = handles[spare];
    const g = mainH.group;
    if (!g || !mainH.inside) return;
    const dt = Math.min(delta, 0.05);
    const st = stageRef.current;
    st.t += dt;
    const mainSize = BOX_SIZES[sizesRef.current[main]];
    const spareSize = BOX_SIZES[sizesRef.current[spare]];

    // ── вигляд коробки на цьому етапі ──
    let offX = 0;
    let offY = 0;
    let wiggle = 0;
    let target: BoxPose = OPEN_POSE;
    /** Перекладання в більшу: час фази (с) і розклад */
    let swapT: number | null = null;
    switch (st.stage) {
      case 'pack': {
        // клапани плавно відкриваються (і коли коробку відкрили знову); поява — знизу, лише вперше
        target = OPEN_POSE;
        if (!entered.current) offY = -(1 - easeOut(clamp01(st.t / ENTER_S))) * 1.3;
        break;
      }
      case 'seal': {
        const s = seal.current;
        s.t += dt;
        if (s.phase === 'start') {
          const books = stacks.current[main].map((u) => flights.current.get(u)).filter((f): f is Flight => !!f && !f.back);
          const total = books.reduce((sum, f) => sum + f.thickness, 0);
          const idx = sizesRef.current[main];
          if (stackFits(total, idx)) {
            s.phase = 'close';
            s.t = 0;
          } else {
            // клапани впруться в книжки: кут упору — з того, наскільки видимий стос вищий за край
            const halves = books.reduce((m, f) => ({ halfLength: Math.max(m.halfLength, f.halfLength), halfDepth: Math.max(m.halfDepth, f.halfDepth) }), {
              halfLength: 0.45,
              halfDepth: 0.3,
            });
            const top = T + 0.002 + Math.min(total, stackRoom(idx));
            s.block = flapBlock(mainSize, top, { halfLength: halves.halfLength + 0.02, halfDepth: halves.halfDepth + 0.02 });
            const next = biggerBox(total, idx);
            setSizes((prev) => {
              const out: [number, number] = [prev[0], prev[1]];
              out[spare] = next;
              return out;
            });
            s.phase = 'jam';
            s.t = 0;
            onBigger?.(next);
          }
        }
        if (s.phase === 'jam') {
          const j = jamPose(s.t, s.block);
          target = { ...OPEN_POSE, shortFlaps: j.shortFlaps, longFlaps: j.longFlaps };
          wiggle = j.wiggle;
          if (s.t >= JAM_S) {
            s.phase = 'swap';
            s.t = 0;
            // згори стосу вниз: верхня книжка перелітає першою й ляже на дно нової коробки
            const order = stacks.current[main].slice().reverse();
            const times = swapTimes(order.length);
            order.forEach((uuid, i) => {
              const f = flights.current.get(uuid);
              if (!f) return;
              f.delay = times.start(i);
              f.dur = SWAP.flight;
              f.t = 0;
            });
          }
        }
        if (s.phase === 'swap') {
          target = OPEN_POSE;
          swapT = s.t;
          const times = swapTimes(Math.max(1, stacks.current[main].length + stacks.current[spare].length));
          if (s.t >= times.end && stacks.current[main].length === 0) {
            // більша тепер основна; мала поїхала
            mainRef.current = spare;
            g.visible = false;
            s.phase = 'close';
            s.t = 0;
            pose.current = { ...OPEN_POSE };
          }
        }
        if (s.phase === 'close') target = sealPose(s.t);
        break;
      }
      case 'address':
        target = SEALED_POSE;
        break;
      case 'send': {
        const m = sendMotion(st.t);
        target = { ...SEALED_POSE, postmark: m.postmark };
        offX = -m.away * 2.6;
        offY = -m.away * 0.35;
        break;
      }
      case 'arrive':
        target = { ...SEALED_POSE, postmark: 1 };
        offX = -(1 - easeOut(clamp01(st.t / ENTER_S))) * 2.6;
        break;
      case 'unpack':
        target = unpackPose(st.t);
        break;
      default:
        target = pose.current;
        offY = -easeIn(clamp01(st.t / GONE_S)) * 1.5;
    }
    const timed = (st.stage === 'seal' && seal.current.phase !== 'swap') || st.stage === 'unpack' || st.stage === 'send';
    pose.current = timed ? target : lerpPose(pose.current, target, 1 - Math.exp(-dt * 9));
    if (st.t >= ENTER_S) entered.current = true;

    // основна могла змінитися (кінець перекладання)
    const nowMain = mainRef.current;
    const nowSpare = (1 - nowMain) as Slot;
    const mH = handles[nowMain];
    const sH = handles[nowSpare];
    const mSize = BOX_SIZES[sizesRef.current[nowMain]];
    const sSize = BOX_SIZES[sizesRef.current[nowSpare]];
    if (!mH.group || !mH.inside) return;

    // ── місце в кадрі. Коробка — у власному шарі з власною камерою (ov): наближення шафи, її зсув праворуч і погляд
    // камери коробки не змінюють — вона завжди та сама. У колонку під накладною її ставить зсув кадру цієї камери
    // (setViewOffset): у перспективі коробка завжди «посередині», а на екрані — де треба ──
    const cam = state.camera as THREE.PerspectiveCamera;
    const ov = overlayCam;
    const W = Math.max(1, state.size.width);
    const Hpx = Math.max(1, state.size.height);
    const aspect = W / Hpx;
    if (ov.aspect !== aspect) ov.aspect = aspect;
    let col: { left: number; right: number; top: number; bottom: number } | null = null;
    // режим марок: плавно з колонки під накладною — на середину кадру, праворуч від альбому, більша й прямо до нас
    const wantStamp = stampModeRef.current ? 1 : 0;
    stampBlend.current += (wantStamp - stampBlend.current) * (1 - Math.exp(-dt * 7));
    if (Math.abs(wantStamp - stampBlend.current) < 0.002) stampBlend.current = wantStamp;
    const sb = stampBlend.current;
    const maxFit = 1 + (STAMP_MAX_FIT - 1) * sb;
    const fill = 0.96 + (STAMP_FILL - 0.96) * sb;
    const slip = columnRef?.current;
    if (slip) {
      const canvas = state.gl.domElement.getBoundingClientRect();
      const s = screenRect(slip);
      const normal = { left: s.left - canvas.left, right: s.right - canvas.left, top: s.bottom - canvas.top + 12, bottom: Hpx - 10 };
      const dock = dockRef?.current?.getBoundingClientRect();
      if (dock && dock.width > 0 && dock.left - canvas.left < normal.right) normal.bottom = Math.min(normal.bottom, dock.top - canvas.top - 10);
      const stageCol = { left: s.right - canvas.left + 28, right: W - 28, top: 20, bottom: Hpx - 20 };
      const mix = (x: number, y: number) => x + (y - x) * sb;
      col = sb > 0 ? { left: mix(normal.left, stageCol.left), right: mix(normal.right, stageCol.right), top: mix(normal.top, stageCol.top), bottom: mix(normal.bottom, stageCol.bottom) } : normal;
    }
    // коробка дивиться на свою камеру завжди однаково (лише в режимі марок — прямо на перед)
    scratch.tiltNow.slerpQuaternions(scratch.tilt, scratch.tiltStamp, sb);
    // обертання навколо власної вертикалі (Q/E) — плавно до потрібної чверті
    turnAngle.current += (turnRef.current * (Math.PI / 2) - turnAngle.current) * (1 - Math.exp(-dt * 9));
    scratch.q.copy(scratch.tiltNow).multiply(scratch.turnQ.setFromAxisAngle(scratch.yAxis, turnAngle.current));

    // Між накладною й доком нема місця (дуже вузьке чи низьке вікно) — коробку не показуємо: лише накладна. Етапи
    // йдуть своїм ходом, тож щойно вікно стане більшим, коробка з'явиться в тому самому стані.
    const roomy = !col || (col.bottom - col.top >= MIN_COLUMN_PX && col.right - col.left >= MIN_COLUMN_PX);
    if (root.current) root.current.visible = roomy;

    // Справжні межі коробки на екрані за масштабу 1 (кути відкритої — з відхиленими клапанами; під час перекладання —
    // більшої з двох): масштаб, щоб лягла в колонку, і зсув кадру, щоб її середина стала посередині колонки.
    // Камера коробки не рухається, тож це просто розрахунок, без підганяння з кадру в кадр.
    ov.clearViewOffset();
    ov.updateProjectionMatrix();
    const ax = OV_TAN_X * (1 - sb) * OV_DIST;
    const ay = OV_TAN_Y * (1 - sb) * OV_DIST;
    if (col && roomy) {
      const measured = swapT !== null && sizesRef.current[nowSpare] > sizesRef.current[nowMain] ? sizesRef.current[nowSpare] : sizesRef.current[nowMain];
      // міряємо необернену: коробка, обертаючись, не міняє розміру в кадрі
      restM.compose(scratch.v2.set(ax, ay, -OV_DIST), scratch.tiltNow, scratch.s.setScalar(1));
      let minX = Infinity;
      let maxX = -Infinity;
      let minY = Infinity;
      let maxY = -Infinity;
      // у режимі марок коробка закрита — міряємо її саму, без відхилених клапанів
      for (const c of sb > 0.5 ? closedCorners[measured] : corners[measured]) {
        scratch.v.copy(c).applyMatrix4(restM).project(ov);
        const px = ((scratch.v.x + 1) / 2) * W;
        const py = ((1 - scratch.v.y) / 2) * Hpx;
        minX = Math.min(minX, px);
        maxX = Math.max(maxX, px);
        minY = Math.min(minY, py);
        maxY = Math.max(maxY, py);
      }
      const box = { left: minX, right: maxX, top: minY, bottom: maxY };
      const target = columnScale(col, box, maxFit, fill);
      // плавно (накладна виросла, режим марок); уперше — одразу
      boxScale.current = boxScale.current < 0 ? target : boxScale.current + (target - boxScale.current) * (1 - Math.exp(-dt * 12));
      // основа коробки на екрані від масштабу не рухається; середина меж — відходить від неї пропорційно масштабу
      scratch.v.set(ax, ay, -OV_DIST).project(ov);
      const shift = frameShift(col, box, { x: ((scratch.v.x + 1) / 2) * W, y: ((1 - scratch.v.y) / 2) * Hpx }, boxScale.current);
      ov.setViewOffset(W, Hpx, shift.x, shift.y, W, Hpx);
      ov.updateProjectionMatrix();
    } else if (boxScale.current < 0) boxScale.current = 1;
    const k = boxScale.current;

    /** Поставити коробку: її місце перед камерою коробки + зсув (в одиницях коробки), масштаб, здригання */
    const place = (grp: THREE.Group, ox: number, oy: number, scaleMul: number, wig: number) => {
      grp.position.set(ax + ox * k, ay + oy * k, -OV_DIST);
      grp.quaternion.copy(scratch.q);
      if (wig) grp.quaternion.multiply(scratch.wig.setFromAxisAngle(scratch.zAxis, wig));
      grp.scale.setScalar(k * scaleMul);
    };

    if (swapT !== null) {
      // стара (основна поки що) відступає праворуч, а коли книжки перелетіли — опускається з кадру; нова — знизу на місце
      const sp = swapPlaces(swapT, Math.max(1, stacks.current[nowMain].length + stacks.current[nowSpare].length), mSize, sSize);
      mH.group.visible = true;
      place(mH.group, sp.old.x, sp.old.y, sp.old.scale, 0);
      if (sH.group) {
        sH.group.visible = true;
        place(sH.group, 0, sp.fresh.y, 1, 0);
        applyPose(sH, sSize, OPEN_POSE, art.mats);
      }
    } else {
      mH.group.visible = true;
      place(mH.group, offX, offY, 1, wiggle);
      if (sH.group) sH.group.visible = false;
    }
    applyPose(mH, mSize, pose.current, art.mats);

    // ── режим марок: марка «в руці» — прозора, там, де ляже; марка під курсором (взяти чи зняти) — підсвічена ──
    const cur = stampCursor?.current;
    if (sH.previewGroup) sH.previewGroup.visible = false;
    let showPreview = false;
    let hovered = -1;
    if (cur && stampModeRef.current && sb > 0.6 && cur.inside && roomy) {
      mH.group.updateMatrixWorld(true);
      const hit = hitAt(cur.x, cur.y);
      if (hit && cur.held && mH.previewGroup && mH.preview) {
        const [sw, sh] = stampSize(cur.held.id);
        const c = clampOnFace(mSize, hit.face, hit.u, hit.v, sw, sh, cur.held.rot);
        const p = facePoint(mSize, hit.face, c.u, c.v, STAMP_LIFT + (stampsRef.current.length + 2) * STAMP_STEP);
        mH.previewGroup.position.set(p[0], p[1], p[2]);
        mH.previewGroup.rotation.set(0, faceYaw(hit.face), 0);
        mH.preview.rotation.set(0, 0, cur.held.rot);
        mH.preview.scale.set(sw, sh, 1);
        const tex = texOf(cur.held.id);
        if (art.mats.preview.map !== tex) {
          art.mats.preview.map = tex;
          art.mats.preview.needsUpdate = true;
        }
        showPreview = true;
      } else if (hit && !cur.held) {
        hovered = stampAt(mSize, stampsRef.current, hit.face, hit.u, hit.v, stampSize);
      }
    }
    if (mH.previewGroup) mH.previewGroup.visible = showPreview;
    if (cur) {
      cur.over = showPreview;
      cur.hot = hovered >= 0;
    }
    const pr = pressed.current;
    if (pr) pr.t += dt;
    mH.stamps.forEach((s, i) => {
      if (!s) return;
      if (i === hovered) {
        s.mat.color.setHex(cur?.removing ? 0xffb2a6 : 0xfff0c2);
        s.mesh.scale.multiplyScalar(1.06);
        s.mesh.position.z += 0.008;
      }
      // щойно наліплена — трохи більша, і «втискається»
      if (pr && pr.index === i && pr.t < 0.35) s.mesh.scale.multiplyScalar(1 + 0.22 * (1 - easeOut(pr.t / 0.35)));
    });
    if (pr && pr.t >= 0.35) pressed.current = null;

    // світло: у кожної коробки своє й іде за нею (поява, від'їзд, перекладання — стара й нова освітлені однаково).
    // Ламп завжди чотири, у схованої коробки вони просто гаснуть: кількість світел не міняється — шейдери не
    // перебудовуються посеред анімації.
    for (const slot of [0, 1] as Slot[]) {
      const rig = rigs.current[slot];
      const grp = handles[slot].group;
      if (!rig.group || !rig.key || !rig.fill) continue;
      if (!grp || !grp.visible) {
        rig.key.intensity = 0;
        rig.fill.intensity = 0;
        continue;
      }
      rig.group.position.copy(grp.position);
      // лампи стоять на місці відносно глядача — коробка обертається під ними
      rig.group.quaternion.copy(scratch.tiltNow);
      rig.group.scale.copy(grp.scale);
      const L = boxLights(BOX_SIZES[sizesRef.current[slot]], grp.scale.x);
      for (const [light, p] of [
        [rig.key, L.key],
        [rig.fill, L.fill],
      ] as const) {
        light.position.set(p.pos[0], p.pos[1], p.pos[2]);
        light.intensity = p.intensity;
        light.distance = p.distance;
      }
    }
    // звідки отримані книжки вилітають на полицю: верх коробки (у її шарі) → та сама точка екрана у світі шафи,
    // на промені камери шафи, трохи перед шафою
    if (anchorRef) {
      anchorRef.current ??= new THREE.Vector3();
      mH.group.updateMatrixWorld(true);
      scratch.v.set(0, mSize.h + 0.25, 0).applyMatrix4(mH.group.matrixWorld).project(ov);
      const nearP = scratch.v2.set(scratch.v.x, scratch.v.y, -1).unproject(cam);
      const farP = scratch.s.set(scratch.v.x, scratch.v.y, 1).unproject(cam);
      const along = Math.abs(farP.z - nearP.z) > 1e-6 ? THREE.MathUtils.clamp((ARRIVAL_Z - nearP.z) / (farP.z - nearP.z), 0, 1) : 0;
      anchorRef.current.copy(nearP).lerp(farP, along);
    }

    // ── книжки ──
    // справжня товщина: забагато — стос стирчить над краєм (тоді клапани не закриються); тоншають книжки лише понад
    // запас над краєм (щоб не росла вежа) і в найбільшій коробці — щоб лягли під клапани
    const stackOf = (slot: Slot) =>
      stackLayout(
        stacks.current[slot].map((u) => flights.current.get(u)?.thickness ?? 0.16),
        stackRoom(sizesRef.current[slot])
      );
    const layouts: [ReturnType<typeof stackLayout>, ReturnType<typeof stackLayout>] = [stackOf(0), stackOf(1)];
    for (const slot of [0, 1] as Slot[]) {
      const insideG = handles[slot].inside;
      if (!insideG) continue;
      stacks.current[slot].forEach((uuid, i) => {
        const f = flights.current.get(uuid);
        if (!f || f.back || !f.landed) return;
        const lay = layouts[slot];
        const slotY = T + 0.002 + lay.centers[i];
        scratch.e.set(0, stackYaw(uuid), Math.PI / 2, 'YXZ');
        scratch.slotQ.setFromEuler(scratch.e);
        // стос перебудувався (вийняли книжку) — плавно на нове місце; щойно показана коробка — одразу
        const ease = f.snap ? 1 : 1 - Math.exp(-dt * 10);
        f.snap = false;
        f.obj.position.lerp(scratch.v2.set(0, slotY, 0), ease);
        f.obj.quaternion.slerp(scratch.slotQ, ease);
        f.obj.scale.x += (lay.squeeze - f.obj.scale.x) * ease;
        f.obj.scale.y = 1;
        f.obj.scale.z = 1;
      });
    }
    // у польоті: з полиці в коробку, чи (перекладання) зі старої коробки в нову
    for (const [uuid, f] of Array.from(flights.current)) {
      if (f.back) continue;
      const transferring = swapT !== null && f.home === nowMain && f.delay > 0;
      if (f.landed && !transferring) continue;
      if (transferring) {
        // чекає своєї черги в старій коробці
        f.delay -= dt;
        if (f.delay > 0) continue;
        // злітає: зі стосу старої — у стос нової (верхня лягає на дно)
        stacks.current[nowMain] = stacks.current[nowMain].filter((u) => u !== uuid);
        stacks.current[nowSpare].push(uuid);
        f.home = nowSpare;
        f.landed = false;
        f.hop = true;
        f.t = 0;
        f.from = { p: f.obj.getWorldPosition(new THREE.Vector3()), q: f.obj.getWorldQuaternion(new THREE.Quaternion()), s: f.obj.getWorldScale(new THREE.Vector3()) };
        root.current?.attach(f.obj);
      }
      const homeG = handles[f.home].inside;
      if (!homeG) continue;
      const lay = layouts[f.home];
      const idx = stacks.current[f.home].indexOf(uuid);
      const lay2 = idx >= 0 && idx < lay.centers.length ? lay : stackOf(f.home);
      const slotY = T + 0.002 + (lay2.centers[Math.max(0, idx)] ?? f.thickness / 2);
      scratch.e.set(0, stackYaw(uuid), Math.PI / 2, 'YXZ');
      scratch.slotQ.setFromEuler(scratch.e);
      f.t += dt;
      const e = easeInOut(clamp01(f.t / f.dur));
      homeG.updateWorldMatrix(true, false);
      if (f.hop) {
        // у системі нової коробки: угору — понад кінчики її відкритих клапанів (з запасом на книжку) — і згори в стос
        const from = homeG.worldToLocal(scratch.v.copy(f.from.p));
        const apex = hopApex(from.y, slotY, openFlapTop(BOX_SIZES[sizesRef.current[f.home]]) + 0.35);
        const p = hop([from.x, from.y, from.z], [0, slotY, 0], apex, e);
        f.obj.position.copy(homeG.localToWorld(scratch.v2.set(p[0], p[1], p[2])));
      } else {
        const to = scratch.v2.set(0, slotY, 0).applyMatrix4(homeG.matrixWorld);
        const pos = arc([f.from.p.x, f.from.p.y, f.from.p.z], [to.x, to.y, to.z], 0.8 * k, e);
        f.obj.position.set(pos[0], pos[1], pos[2]);
      }
      homeG.getWorldQuaternion(scratch.q).multiply(scratch.slotQ);
      f.obj.quaternion.slerpQuaternions(f.from.q, scratch.q, e);
      f.obj.scale.lerpVectors(f.from.s, scratch.s.set(k * lay2.squeeze, k, k), e);
      if (f.t >= f.dur) {
        homeG.attach(f.obj);
        f.obj.position.set(0, slotY, 0);
        f.obj.quaternion.copy(scratch.slotQ);
        f.obj.scale.set(lay2.squeeze, 1, 1);
        f.landed = true;
        f.hop = false;
        f.delay = 0;
      }
    }
    // вийняті — дугою назад до своєї книжки на полиці, і зникають
    for (const [uuid, f] of Array.from(flights.current)) {
      if (!f.back) continue;
      f.t += dt;
      const src = getBookMesh(uuid);
      const e = easeInOut(clamp01(f.t / FLIGHT_S));
      if (src) {
        shelfToBox(src, scratch.v, scratch.q, scratch.s);
        const pos = arc([f.from.p.x, f.from.p.y, f.from.p.z], [scratch.v.x, scratch.v.y, scratch.v.z], 0.6 * k, e);
        f.obj.position.set(pos[0], pos[1], pos[2]);
        f.obj.quaternion.slerpQuaternions(f.from.q, scratch.q, e);
        f.obj.scale.lerpVectors(f.from.s, scratch.s, e);
      }
      if (f.t >= FLIGHT_S || !src) {
        f.obj.removeFromParent();
        flights.current.delete(uuid);
      }
    }

    // ── етап скінчився ──
    if (st.stage === 'seal') {
      if (seal.current.phase === 'close' && seal.current.t >= SEAL_S && !st.fired) {
        st.fired = true;
        onStageDone?.('seal');
      }
    } else {
      const dur = STAGE_S[st.stage];
      if (!st.fired && dur > 0 && st.t >= dur) {
        st.fired = true;
        onStageDone?.(st.stage);
      }
    }
  });

  const m = art.mats;
  // світло кімнати в шарі коробки — те саме, що в шафі (тема), але стале: не залежить від того, де камера шафи
  const room = roomLights;
  return createPortal(
    <>
      <ambientLight intensity={room.ambient.intensity} color={room.ambient.color} />
      <directionalLight position={[1.6, 1.4, 4]} intensity={room.key.intensity * ROOM_KEY_SHARE} color={room.key.color} />
      <directionalLight position={[-4, 1.2, 3.5]} intensity={room.fill.intensity} color={room.fill.color} />
      <directionalLight position={[0, -1.6, 3]} intensity={room.bounce.intensity} color={room.bounce.color} />
      <group ref={root}>
      {/* своє світло кожної коробки (іде за нею): вона ближче до камери, ніж прожектори шафи; місце й яскравість —
          щокадру за її розміром і масштабом (boxLights) */}
      {([0, 1] as Slot[]).map((slot) => (
        <group
          key={slot}
          ref={(g) => {
            rigs.current[slot].group = g;
          }}
        >
          <pointLight
            ref={(l) => {
              rigs.current[slot].key = l;
            }}
            intensity={0}
            distance={4}
            decay={2}
            color="#fff4e2"
          />
          <pointLight
            ref={(l) => {
              rigs.current[slot].fill = l;
            }}
            intensity={0}
            distance={3.5}
            decay={2}
            color="#ffe6c4"
          />
        </group>
      ))}
      <Carton size={BOX_SIZES[sizes[0]]} mats={m} handle={handles[0]} brand={texts.brand} fragile={texts.fragile} stamps={stamps} texOf={texOf} />
      <Carton size={BOX_SIZES[sizes[1]]} mats={m} handle={handles[1]} brand={texts.brand} fragile={texts.fragile} stamps={stamps} texOf={texOf} />
      </group>
    </>,
    overlayScene
  );
}

export default ParcelBox3D;
