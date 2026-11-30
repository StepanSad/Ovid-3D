import { describe, expect, it } from 'vitest';
import {
  BOX,
  BOX_SIZES,
  FLAP_OPEN,
  JAM_S,
  LIGHT_REF_SCALE,
  PACK_OVER,
  SEAL_S,
  SWAP,
  UNPACK_S,
  arc,
  flapSizes,
  biggerBox,
  columnScale,
  boxLightAt,
  boxLights,
  boxSizeFor,
  flapBlock,
  frameShift,
  hop,
  hopApex,
  innerHeight,
  jamPose,
  openFlapTop,
  openHalfWidth,
  sealPose,
  sendMotion,
  stackFits,
  stackLayout,
  stackRoom,
  stackYaw,
  swapPlaces,
  swapTimes,
  unpackPose,
} from '../../src/components/shelf3d/parcelMotion';

describe('parcel box in 3D', () => {
  it('closes the lid without coincident faces: the long flaps meet at a seam, their ends sit inside the sides', () => {
    const t = BOX.wall;
    for (const size of BOX_SIZES) {
      const { long, short } = flapSizes(size);
      // довгі клапани від завіс (±(d/2 − t/2)) до середини: між ними шов, а не смуга, де вони налягають
      const seam = size.d / 2 - t / 2 - long[2];
      expect(seam).toBeGreaterThan(0);
      expect(seam).toBeLessThan(0.005);
      // торці довгих — усередині боків, не в їхній площині (і не помітно коротші)
      expect(long[0]).toBeLessThan(size.w);
      expect(size.w - long[0]).toBeLessThan(0.01);
      // короткі не торкаються передньої й задньої стінок
      expect(short[2]).toBeLessThan(size.d - 2 * t);
      expect(long[1]).toBe(t);
      expect(short[1]).toBe(t);
    }
  });

  it('seals in order: short flaps, long flaps over them, tape, stamp, then the address label', () => {
    expect(sealPose(0)).toEqual({ shortFlaps: 0, longFlaps: 0, tape: 0, stamp: 0, label: 0, postmark: 0 });
    const mid = sealPose(0.5);
    expect(mid.shortFlaps).toBe(1);
    expect(mid.longFlaps).toBeGreaterThan(0);
    expect(mid.tape).toBe(0);
    const taped = sealPose(1.28);
    expect(taped.longFlaps).toBe(1);
    expect(taped.tape).toBe(1);
    expect(taped.stamp).toBe(0);
    expect(sealPose(SEAL_S)).toEqual({ shortFlaps: 1, longFlaps: 1, tape: 1, stamp: 1, label: 1, postmark: 0 });
  });

  it('unpacks the other way round: tape first, then the long flaps, then the short ones', () => {
    expect(unpackPose(0)).toMatchObject({ tape: 1, longFlaps: 1, shortFlaps: 1 });
    // скотч уже зірвано, а довгі клапани ледь рушили
    expect(unpackPose(0.3).tape).toBe(0);
    expect(unpackPose(0.3).longFlaps).toBeGreaterThan(0.99);
    expect(unpackPose(0.3).shortFlaps).toBe(1);
    expect(unpackPose(UNPACK_S)).toMatchObject({ tape: 0, longFlaps: 0, shortFlaps: 0, stamp: 1, label: 1 });
  });

  it('cancels the stamp before the box drives away', () => {
    expect(sendMotion(0.35)).toMatchObject({ postmark: 1, away: 0 });
    expect(sendMotion(1.2).away).toBe(1);
  });

  it('stacks books one strictly on another; a tall stack makes them all thinner, so none pokes over the flaps', () => {
    expect(stackLayout([0.1, 0.2])).toEqual({ centers: [0.05, 0.2], squeeze: 1 });
    const inner = BOX.h - BOX.wall * 3;
    const thick = [0.3, 0.3, 0.3];
    const { centers, squeeze } = stackLayout(thick);
    expect(squeeze).toBeCloseTo(inner / 0.9);
    // низ кожної книжки — рівно верх попередньої: ні взаємопроникнення, ні однієї площини на дві обкладинки
    for (let i = 1; i < 3; i++) {
      expect(centers[i] - (thick[i] * squeeze) / 2).toBeCloseTo(centers[i - 1] + (thick[i - 1] * squeeze) / 2);
    }
    expect(centers[0] - (thick[0] * squeeze) / 2).toBeCloseTo(0);
    expect(centers[2] + (thick[2] * squeeze) / 2).toBeCloseTo(inner);
  });

  it('turns each book a little, always the same way for the same book', () => {
    expect(stackYaw('abc')).toBe(stackYaw('abc'));
    expect(Math.abs(stackYaw('abc'))).toBeLessThanOrEqual(0.11);
  });

  it('scales the box (drawn by its own camera) to fit the column, never above its usual size', () => {
    const col = { left: 24, right: 324, top: 436, bottom: 735 };
    // за масштабу 1 коробка 280×200 px — вміщається, але більшою за звичайну не стає
    expect(columnScale(col, { left: 0, right: 280, top: 0, bottom: 200 })).toBe(1);
    // широка — по ширині колонки
    expect(columnScale(col, { left: 0, right: 600, top: 0, bottom: 200 })).toBeCloseTo((300 * 0.96) / 600);
    // висока — по висоті
    expect(columnScale(col, { left: 0, right: 200, top: 0, bottom: 600 })).toBeCloseTo((299 * 0.96) / 600);
    // режим марок: можна більшою, і займає меншу частку місця
    expect(columnScale({ left: 300, right: 1280, top: 20, bottom: 780 }, { left: 0, right: 280, top: 0, bottom: 200 }, 3, 0.74)).toBeCloseTo(
      Math.min(3, (980 * 0.74) / 280, (760 * 0.74) / 200)
    );
  });

  it('shifts the box camera frame so the box sits in the middle of the column, at any scale', () => {
    const col = { left: 24, right: 324, top: 436, bottom: 736 };
    const box = { left: 300, right: 520, top: 200, bottom: 360 };
    const anchor = { x: 410, y: 330 };
    for (const s of [0.4, 1, 2]) {
      const shift = frameShift(col, box, anchor, s);
      // середина меж за масштабу s (основа на місці) мінус зсув — посередині колонки
      const cx = anchor.x + ((box.left + box.right) / 2 - anchor.x) * s - shift.x;
      const cy = anchor.y + ((box.top + box.bottom) / 2 - anchor.y) * s - shift.y;
      expect(cx).toBeCloseTo(174);
      expect(cy).toBeCloseTo(586);
    }
  });

  it('flies along an arc above both ends', () => {
    const from: [number, number, number] = [0, 0, 0];
    const to: [number, number, number] = [2, -1, 1];
    expect(arc(from, to, 0.8, 0)).toEqual(from);
    expect(arc(from, to, 0.8, 1)).toEqual(to);
    expect(arc(from, to, 0.8, 0.5)[1]).toBeGreaterThan(0);
  });

  describe('a stack too tall for the box: the flaps hit the books and a bigger box comes', () => {
    // книжка на полиці: товщина — частка висоти (0.18…0.35), довжина 1, ширина обкладинки 0.7
    const book = { halfLength: 0.5, halfDepth: 0.35 };

    it('has boxes that only grow, and picks the smallest one the stack fits under the flaps', () => {
      for (let i = 1; i < BOX_SIZES.length; i++) {
        expect(BOX_SIZES[i].h).toBeGreaterThan(BOX_SIZES[i - 1].h);
        expect(BOX_SIZES[i].w).toBeGreaterThanOrEqual(BOX_SIZES[i - 1].w);
        expect(BOX_SIZES[i].d).toBeGreaterThanOrEqual(BOX_SIZES[i - 1].d);
      }
      // кожна коробка вміщує книжку завдовжки 1 і завширшки 0.7 (лежить обкладинкою догори)
      for (const s of BOX_SIZES) {
        expect(s.w - BOX.wall * 2).toBeGreaterThan(1);
        expect(s.d - BOX.wall * 2).toBeGreaterThan(0.7);
      }
      expect(boxSizeFor(0.32)).toBe(0); // одна товста
      expect(boxSizeFor(0.64)).toBe(1); // дві товсті
      expect(boxSizeFor(4 * 0.32)).toBe(2); // чотири товсті
      expect(boxSizeFor(5 * 0.35)).toBe(3);
      expect(boxSizeFor(9)).toBe(BOX_SIZES.length - 1); // більшої нема — найбільша
      for (let i = 0; i < BOX_SIZES.length; i++) expect(boxSizeFor(innerHeight(BOX_SIZES[i]))).toBe(i);
    });

    it('lets the stack stick out over the rim while packing, but not into a tower', () => {
      expect(stackRoom(0)).toBeCloseTo(innerHeight(BOX_SIZES[0]) + PACK_OVER);
      // у найбільшій — лише під клапани: там книжки тоншають, щоб коробка закрилась
      expect(stackRoom(BOX_SIZES.length - 1)).toBeCloseTo(innerHeight(BOX_SIZES[BOX_SIZES.length - 1]));
      // дві товсті книжки в малій коробці — своєю товщиною, стирчать над краєм
      expect(stackLayout([0.32, 0.32], stackRoom(0)).squeeze).toBe(1);
      expect(0.64).toBeGreaterThan(innerHeight(BOX_SIZES[0]));
      // шість — уже тоншають, щоб верх стосу не виріс вище запасу
      const six = stackLayout(Array(6).fill(0.32), stackRoom(0));
      expect(six.squeeze).toBeLessThan(1);
      expect(six.centers[5] + (0.32 * six.squeeze) / 2).toBeCloseTo(stackRoom(0));
    });

    it('knows when the flaps will close, and which bigger box to take', () => {
      expect(stackFits(0.32, 0)).toBe(true);
      expect(stackFits(0.64, 0)).toBe(false);
      expect(stackFits(0.64, 1)).toBe(true);
      expect(stackFits(9, BOX_SIZES.length - 1)).toBe(true);
      // щонайменше на розмір більша — навіть коли стос ледь стирчить
      expect(biggerBox(innerHeight(BOX_SIZES[0]) + 0.01, 0)).toBe(1);
      // і одразу та, куди стос ляже
      expect(biggerBox(4 * 0.32, 0)).toBe(2);
      expect(biggerBox(9, 1)).toBe(BOX_SIZES.length - 1);
      expect(biggerBox(9, BOX_SIZES.length - 1)).toBe(BOX_SIZES.length - 1);
    });

    it('stops each flap where it touches the edge of the top book', () => {
      const s = BOX_SIZES[0];
      // стос під краєм — клапани закриваються до кінця
      expect(flapBlock(s, s.h - BOX.wall - 0.01, book)).toEqual({ long: 1, short: 1 });
      const over = 0.2;
      const b = flapBlock(s, s.h - BOX.wall + over, book);
      // кут, на якому клапан торкається краю книжки: tan = висота над краєм / щілина між книжкою й стінкою
      const gapLong = s.d / 2 - BOX.wall - book.halfDepth;
      const gapShort = s.w / 2 - BOX.wall - book.halfLength;
      expect(Math.tan((1 - b.long) * FLAP_OPEN)).toBeCloseTo(over / gapLong, 6);
      expect(Math.tan((1 - b.short) * FLAP_OPEN)).toBeCloseTo(over / gapShort, 6);
      expect(b.long).toBeGreaterThan(0);
      expect(b.long).toBeLessThan(1);
      // вищий стос — клапан зупиняється раніше
      const higher = flapBlock(s, s.h - BOX.wall + 0.4, book);
      expect(higher.long).toBeLessThan(b.long);
      expect(higher.short).toBeLessThan(b.short);
    });

    it('tries the short flaps first, as when sealing: they hit the books twice and give up; the long ones stay open', () => {
      for (const block of [
        { long: 0.4, short: 0.45 },
        { long: 0.05, short: 0.08 },
      ]) {
        let reached = 0;
        let prev = jamPose(0, block).shortFlaps;
        // з відкритого положення — те саме, що було перед спробою
        expect(prev).toBe(0);
        for (let i = 1; i <= Math.round(JAM_S / 0.005); i++) {
          const t = i * 0.005;
          const j = jamPose(t, block);
          // короткі — до упору, не крізь книжки; довгі й не рушають (не проходять крізь короткі)
          expect(j.shortFlaps).toBeLessThanOrEqual(block.short + 1e-9);
          expect(j.shortFlaps).toBeGreaterThanOrEqual(0);
          expect(j.longFlaps).toBe(0);
          // плавно, без стрибків між відрізками
          expect(Math.abs(j.shortFlaps - prev)).toBeLessThan(0.03);
          prev = j.shortFlaps;
          if (Math.abs(j.shortFlaps - block.short) < 1e-3) reached++;
        }
        expect(reached).toBeGreaterThan(0);
        // перший удар — і відскок; другий натиск — знову до упору
        expect(jamPose(0.45, block).shortFlaps).toBeCloseTo(block.short);
        expect(jamPose(0.535, block).shortFlaps).toBeLessThan(block.short);
        expect(jamPose(0.85, block).shortFlaps).toBeCloseTo(block.short);
        // здалися: клапани знову відкриті
        expect(jamPose(JAM_S, block).shortFlaps).toBeCloseTo(0);
      }
      // коробка здригається саме від ударів — щойно клапан доходить до книжок
      const shake = (t: number) => Math.abs(jamPose(t, { long: 0.4, short: 0.4 }).wiggle);
      const peak = Math.max(...[0.44, 0.45, 0.46, 0.47, 0.48, 0.49, 0.5].map(shake));
      expect(peak).toBeGreaterThan(0.01);
      // і не раніше: поки клапан ще йде до книжок, коробка спокійна
      expect(shake(0.3)).toBeLessThan(0.002);
      expect(shake(0.2)).toBeLessThan(0.001);
      expect(shake(1.3)).toBeLessThan(0.001);
    });

    it('moves the books one by one after the bigger box is up, and sends the old one away after the last', () => {
      const times = swapTimes(3);
      expect(times.start(0)).toBeCloseTo(SWAP.firstBook);
      expect(times.start(2)).toBeCloseTo(SWAP.firstBook + 2 * SWAP.gap);
      expect(times.leaveAt).toBeCloseTo(times.start(2) + SWAP.flight);
      expect(times.end).toBeCloseTo(times.leaveAt + SWAP.leave);
      // нова коробка встигає піднятися, перш ніж полетить перша книжка
      expect(SWAP.firstBook).toBeGreaterThanOrEqual(SWAP.rise);
      expect(swapPlaces(SWAP.rise, 3, BOX_SIZES[0], BOX_SIZES[2]).fresh.y).toBeCloseTo(0);
    });

    it('puts the old box aside without its open flaps touching the new one, then drops it out of the frame', () => {
      const small = BOX_SIZES[0];
      const big = BOX_SIZES[2];
      expect(openHalfWidth(big)).toBeGreaterThan(openHalfWidth(small));
      const start = swapPlaces(0, 3, small, big);
      expect(start.old).toEqual({ x: 0, y: 0, scale: 1 });
      // нова — ще під кадром
      expect(start.fresh.y).toBeLessThan(-big.h);
      const aside = swapPlaces(SWAP.rise, 3, small, big);
      expect(aside.old.x - openHalfWidth(small) * aside.old.scale).toBeGreaterThan(openHalfWidth(big));
      expect(aside.old.scale).toBeLessThan(1);
      expect(aside.fresh.y).toBeCloseTo(0);
      // поки летять книжки — стара стоїть на місці
      const { leaveAt, end } = swapTimes(3);
      expect(swapPlaces(leaveAt, 3, small, big).old).toEqual(aside.old);
      // пішла вниз, за кадр
      expect(swapPlaces(end, 3, small, big).old.y).toBeLessThan(-(small.h + 2));
    });

    it('carries a book up over the open flaps of the new box and drops it in from above', () => {
      const big = BOX_SIZES[2];
      expect(openFlapTop(big)).toBeGreaterThan(big.h);
      const from: [number, number, number] = [2.1, 0.6, 0.4];
      const to: [number, number, number] = [0, 0.2, 0];
      const clear = openFlapTop(big) + 0.35;
      const apex = hopApex(from[1], to[1], clear);
      expect(hop(from, to, apex, 0)).toEqual(from);
      const end = hop(from, to, apex, 1);
      expect(end[0]).toBeCloseTo(to[0]);
      expect(end[1]).toBeCloseTo(to[1]);
      expect(end[2]).toBeCloseTo(to[2]);
      // десь посередині — на висоті кінчиків клапанів із запасом на книжку
      expect(hop(from, to, apex, 0.5)[1]).toBeCloseTo(clear);
      // поки центр книжки над стінкою чи відкритим клапаном нової коробки — він вище за кінчики клапанів;
      // нижче краю книжка опускається, лише коли вже над отвором коробки
      const flapOut = Math.sin(FLAP_OPEN - Math.PI / 2) * (big.d / 2);
      let overFlaps = 0;
      for (let e = 0; e <= 1; e += 0.01) {
        const [x, y] = hop(from, to, apex, e);
        if (Math.abs(x) >= big.w / 2 - 0.1 && Math.abs(x) <= big.w / 2 + flapOut + 0.1) {
          overFlaps++;
          expect(y).toBeGreaterThan(openFlapTop(big));
        }
        // біля нової коробки нижче її краю книжка буває лише над отвором (не в стінці)
        if (y < big.h && Math.abs(x) <= big.w / 2 + flapOut + 0.1) expect(Math.abs(x)).toBeLessThan(big.w / 2 - BOX.wall);
      }
      expect(overFlaps).toBeGreaterThan(0);
    });

    it('lights every box from above and in front, equally bright at any size in the frame', () => {
      // мала коробка в масштабі, під який світло підбирали, — те саме світло, що й було
      const ref = boxLights(BOX_SIZES[0], LIGHT_REF_SCALE);
      expect(ref.key.pos[0]).toBeCloseTo(0.7);
      expect(ref.key.pos[1]).toBeCloseTo(1.4);
      expect(ref.key.pos[2]).toBeCloseTo(1.3);
      expect(ref.key.intensity).toBeCloseTo(3.2);
      expect(ref.key.distance).toBeCloseTo(4);
      expect(ref.fill.pos[0]).toBeCloseTo(-1.2);
      expect(ref.fill.pos[1]).toBeCloseTo(0.6);
      expect(ref.fill.pos[2]).toBeCloseTo(0.8);
      expect(ref.fill.intensity).toBeCloseTo(1.4);
      // освітленість середини верху (I·cos / r², r — у світі, тобто × k): однакова для будь-якого масштабу й розміру
      const topLight = (size: (typeof BOX_SIZES)[number], k: number) => {
        const { key } = boxLights(size, k);
        const dx = key.pos[0];
        const dy = key.pos[1] - size.h;
        const dz = key.pos[2];
        const r = Math.hypot(dx, dy, dz);
        return (key.intensity * (dy / r)) / (r * k) ** 2;
      };
      const base = topLight(BOX_SIZES[0], LIGHT_REF_SCALE);
      expect(topLight(BOX_SIZES[0], 0.3)).toBeCloseTo(base, 6);
      for (const s of BOX_SIZES) {
        const { key } = boxLights(s, 0.37);
        // лампа над верхом коробки й перед нею — верх не в тіні
        expect(key.pos[1]).toBeGreaterThan(s.h + 0.9);
        expect(key.pos[2]).toBeGreaterThan(s.d / 2 + 0.8);
        expect(topLight(s, 0.37)).toBeCloseTo(base, 6);
      }
    });

    it('lights a tall box like the small one: its left side as bright, and the front fading downwards just as gently', () => {
      const small = BOX_SIZES[0];
      const leftMid = (s: (typeof BOX_SIZES)[number]) => boxLightAt(s, [-s.w / 2, s.h / 2, 0], [-1, 0, 0]);
      const front = (s: (typeof BOX_SIZES)[number], v: number) => boxLightAt(s, [0, v * s.h, s.d / 2], [0, 0, 1]);
      for (const s of BOX_SIZES) {
        // лівий бік — як у малої (ліва лампа вирівняна саме по ньому)
        expect(leftMid(s) / leftMid(small)).toBeGreaterThan(0.85);
        expect(leftMid(s) / leftMid(small)).toBeLessThan(1.25);
        // перед: угорі не біліший, ніж у малої (не пересвічений), і донизу спадає не різкіше, ніж у малої
        expect(front(s, 0.9)).toBeLessThanOrEqual(front(small, 0.9) * 1.08);
        expect(front(s, 0.1) / front(s, 0.9)).toBeGreaterThanOrEqual((front(small, 0.1) / front(small, 0.9)) * 0.85);
      }
    });
  });
});
