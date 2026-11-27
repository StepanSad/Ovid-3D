import { describe, it, expect, beforeEach } from 'vitest';
import {
  SHELF_THEMES,
  DEFAULT_SHELF_THEME_ID,
  getShelfTheme,
  loadShelfThemePref,
  saveShelfThemePref,
} from '../../src/components/shelf3d/shelfThemes';

const HEX = /^#[0-9a-f]{6}$/i;

describe('shelf themes', () => {
  it('has unique ids and walnut as the default first entry', () => {
    const ids = SHELF_THEMES.map((t) => t.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(DEFAULT_SHELF_THEME_ID).toBe('walnut');
    expect(SHELF_THEMES[0].id).toBe('walnut');
  });

  it('every theme has valid colors and surface params', () => {
    for (const th of SHELF_THEMES) {
      expect(th.swatch).toMatch(HEX);
      expect(th.room).toMatch(HEX);
      expect(th.ghost).toMatch(HEX);
      for (const s of [th.board, th.side, th.back]) {
        expect(s.color).toMatch(HEX);
        expect(s.roughness).toBeGreaterThanOrEqual(0);
        expect(s.roughness).toBeLessThanOrEqual(1);
        expect(s.metalness).toBeGreaterThanOrEqual(0);
        expect(s.metalness).toBeLessThanOrEqual(1);
      }
    }
  });

  it('every theme defines its own reading desk, and the light themes are not walnut brown', () => {
    for (const th of SHELF_THEMES) {
      expect(th.desk.color).toMatch(HEX);
      expect(th.desk.edge).toMatch(HEX);
      expect(th.desk.roughness).toBeGreaterThanOrEqual(0);
      expect(th.desk.roughness).toBeLessThanOrEqual(1);
      expect(th.desk.metalness).toBeGreaterThanOrEqual(0);
      expect(th.desk.metalness).toBeLessThanOrEqual(1);
      expect(th.desk.grain).toBeGreaterThanOrEqual(0);
      expect(th.desk.grain).toBeLessThanOrEqual(1);
    }
    // яскравість стільниці (середнє RGB)
    const lum = (hex: string) => {
      const n = parseInt(hex.slice(1), 16);
      return ((n >> 16) + ((n >> 8) & 255) + (n & 255)) / 3;
    };
    expect(lum(getShelfTheme('walnut').desk.color)).toBeLessThan(90);
    expect(lum(getShelfTheme('white').desk.color)).toBeGreaterThan(190);
    // сталевий стіл — графіт: світліший за горіх, але темніший за фон, щоб його було видно
    expect(lum(getShelfTheme('steel').desk.color)).toBeGreaterThan(90);
    expect(lum(getShelfTheme('steel').desk.color)).toBeLessThan(160);
    // метал без волокон дерева
    expect(getShelfTheme('steel').desk.grain).toBe(0);
  });

  it('structure params stay in sensible ranges', () => {
    for (const th of SHELF_THEMES) {
      const s = th.structure;
      for (const v of [s.chrome, s.plainBack, s.grain]) {
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThanOrEqual(1);
      }
      expect(s.boardScale).toBeGreaterThan(0.2);
      expect(s.boardScale).toBeLessThanOrEqual(1);
      expect(s.sideScale).toBeGreaterThan(0.2);
      expect(s.sideScale).toBeLessThanOrEqual(1);
    }
    // Steel is the structural outlier: thin panels, chrome on, no grain.
    const steel = getShelfTheme('steel').structure;
    expect(steel.chrome).toBe(1);
    expect(steel.grain).toBe(0);
    expect(steel.boardScale).toBeLessThan(0.5);
  });

  it('light rigs have valid colors and sane intensities', () => {
    for (const th of SHELF_THEMES) {
      for (const l of [
        th.lights.ambient,
        th.lights.key,
        th.lights.fill,
        th.lights.bounce,
      ]) {
        expect(l.color).toMatch(HEX);
        expect(l.intensity).toBeGreaterThan(0);
        expect(l.intensity).toBeLessThan(3);
      }
    }
  });

  it('resolves unknown ids to the default theme', () => {
    expect(getShelfTheme('nope').id).toBe(DEFAULT_SHELF_THEME_ID);
    expect(getShelfTheme(null).id).toBe(DEFAULT_SHELF_THEME_ID);
    expect(getShelfTheme('steel').id).toBe('steel');
  });

  describe('preference persistence', () => {
    beforeEach(() => localStorage.clear());

    it('round-trips a saved theme', () => {
      saveShelfThemePref('white');
      expect(loadShelfThemePref()).toBe('white');
    });

    it('falls back to default for missing or unknown saved values', () => {
      expect(loadShelfThemePref()).toBe(DEFAULT_SHELF_THEME_ID);
      localStorage.setItem('ovid_shelf_theme', 'no-such-theme');
      expect(loadShelfThemePref()).toBe(DEFAULT_SHELF_THEME_ID);
    });
  });
});
