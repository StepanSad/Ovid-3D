import { describe, expect, it } from 'vitest';
import { coverRect, deskTopY, visibleRims } from '../../src/components/shelf3d/readingCover';

const PW = 1.2;
const PH = 1.75;
const RIM = 0.022;

// камера поза центром і під кутом (як у читальній сцені: книга нахилена, камера нижче й правіше за вісь)
const CAMS = [
  { x: 0, y: 0.3, z: 3.4 },
  { x: 0.1, y: -0.2, z: 2.6 },
  { x: -0.15, y: 0.5, z: 4.1 },
];

describe('reading-desk cover', () => {
  it('the visible rim is the same on all four sides, whatever the depth and camera', () => {
    for (const cam of CAMS) {
      for (const [dl, dr] of [
        [0.024, 0.112],
        [0.112, 0.024],
        [0.07, 0.07],
      ]) {
        for (const [side, depth] of [
          ['left', dl],
          ['right', dr],
        ] as const) {
          const rect = coverRect(side, PW, PH, depth, cam, RIM);
          const rims = visibleRims(rect, side, PW, PH, depth, cam);
          expect(rims.outer).toBeCloseTo(RIM, 9);
          expect(rims.top).toBeCloseTo(RIM, 9);
          expect(rims.bottom).toBeCloseTo(RIM, 9);
        }
      }
    }
  });

  it('regression: the previous centred cover left a different rim on each side', () => {
    // Старий варіант: картонка pageW + 0.04 по центру сторінки, без урахування камери
    const cam = CAMS[0];
    const old = (side: 'left' | 'right', depth: number) => {
      const centerX = side === 'left' ? -PW / 2 : PW / 2;
      const rect = { width: PW + 0.04, height: PH + 0.04, centerX, centerY: 0 };
      return visibleRims(rect, side, PW, PH, depth, cam);
    };
    const left = old('left', 0.024);
    const right = old('right', 0.112);
    // на екрані краї сходяться не там, де сторінки: різні поля й навіть різні знаки зверху та знизу
    expect(Math.abs(left.outer - right.outer)).toBeGreaterThan(0.01);
    expect(Math.abs(right.top - right.bottom)).toBeGreaterThan(0.005);
  });

  it('a deeper cover must be larger, a camera at the page centre gives a symmetric rectangle', () => {
    const cam = { x: -PW / 2, y: 0, z: 3.4 }; // вісь через центр лівої сторінки
    const shallow = coverRect('left', PW, PH, 0.02, cam, RIM);
    const deep = coverRect('left', PW, PH, 0.11, cam, RIM);
    expect(deep.width).toBeGreaterThan(shallow.width);
    expect(deep.height).toBeGreaterThan(shallow.height);
    expect(deep.centerY).toBeCloseTo(0, 9); // камера на осі — зсуву по y немає
  });

  it('left and right covers mirror each other for a camera on the spine axis and equal depth', () => {
    const cam = { x: 0, y: 0, z: 3.4 };
    const left = coverRect('left', PW, PH, 0.05, cam, RIM);
    const right = coverRect('right', PW, PH, 0.05, cam, RIM);
    expect(right.width).toBeCloseTo(left.width, 9);
    expect(right.height).toBeCloseTo(left.height, 9);
    expect(right.centerX).toBeCloseTo(-left.centerX, 9);
    expect(right.centerY).toBeCloseTo(left.centerY, 9);
  });

  it('a camera above the book shifts the deeper cover down (parallax) — rim stays equal top and bottom', () => {
    const cam = { x: 0, y: 1.2, z: 3 };
    const rect = coverRect('right', PW, PH, 0.1, cam, RIM);
    expect(rect.centerY).toBeLessThan(0); // промінь іде вниз за площину сторінок, тож картонка нижче
    const rims = visibleRims(rect, 'right', PW, PH, 0.1, cam);
    expect(rims.top).toBeCloseTo(rims.bottom, 9);
  });

  it('keeps going past the spine so there is no gap in the middle', () => {
    const cam = { x: 0, y: 0, z: 3.4 };
    const left = coverRect('left', PW, PH, 0.05, cam, RIM, 0.02);
    expect(left.centerX + left.width / 2).toBeGreaterThan(0);
    const right = coverRect('right', PW, PH, 0.05, cam, RIM, 0.02);
    expect(right.centerX - right.width / 2).toBeLessThan(0);
  });

  it('a camera behind the pages does not break (falls back to no projection)', () => {
    const rect = coverRect('left', PW, PH, 0.05, { x: 0, y: 0, z: -1 }, RIM);
    expect(Number.isFinite(rect.width)).toBe(true);
    expect(rect.width).toBeGreaterThan(PW);
  });
});

describe('deskTopY', () => {
  const OFFSET = -2.34 - -1.45; // стіл на 0.89 нижче книги у спокої
  const TOUCH = 0.003;

  it('follows the book at a fixed offset while the covers are high enough (the resting pose is unchanged)', () => {
    // у спокої найнижча точка товстої палітурки −2.343: стіл −2.34, як і був
    expect(deskTopY(-1.45, OFFSET, -2.343, TOUCH)).toBeCloseTo(-2.34, 9);
    // тонка палітурка вище за стіл: стіл не рухається, скільки б вона не піднімалась
    expect(deskTopY(-1.45, OFFSET, -2.29, TOUCH)).toBeCloseTo(-2.34, 9);
  });

  it('never rises above the lowest cover, even when the covers sit lower than at rest (the book is still rising)', () => {
    // у кадрі відкривання палітурка нижча на 0.117: стіл опускається разом з нею
    const lowest = -2.343 - 0.117;
    const desk = deskTopY(-1.45, OFFSET, lowest, TOUCH);
    expect(desk).toBeCloseTo(lowest + TOUCH, 9);
    expect(lowest - desk).toBeGreaterThanOrEqual(-TOUCH - 1e-12);
  });

  it('keeps the invariant over a whole rise: the cover is never clipped by more than the touch allowance', () => {
    // книжка піднімається з −10 до −1.45; палітурка за камерою лежить нижче, ніж у спокої, на 0.12·e^(−8t)
    for (let t = 0; t <= 1.5; t += 1 / 60) {
      const bookY = -1.45 + (-10 + 1.45) * Math.exp(-8 * t);
      const lowest = bookY - 0.893 - 0.12 * Math.exp(-8 * t);
      const desk = deskTopY(bookY, OFFSET, lowest, TOUCH);
      expect(lowest - desk).toBeGreaterThanOrEqual(-TOUCH - 1e-12);
      expect(desk).toBeLessThanOrEqual(bookY + OFFSET + 1e-12);
    }
  });

  it('without covers the desk just follows the book', () => {
    expect(deskTopY(-10, OFFSET, Infinity, TOUCH)).toBeCloseTo(-10.89, 9);
  });
});
