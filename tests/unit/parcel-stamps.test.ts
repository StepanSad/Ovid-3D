import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CARD_PX_SCALE,
  DEFAULT_STAMP_ID,
  STAMPS,
  STAMP_PX,
  STAMP_SHEETS,
  drawStamp,
  isDestination,
  isPostage,
  isService,
  onePerBoxSheet,
  stampById,
  stampCanvas,
  stampsOfSheet,
} from '../../src/components/shelf3d/parcelStamps';
import { DEFAULT_PLACEMENT } from '../../src/components/shelf3d/stampPlacement';
import { en } from '../../src/i18n/en';
import { uk } from '../../src/i18n/uk';

afterEach(() => vi.restoreAllMocks());

describe('stamp album', () => {
  it('has every stamp once, each on a sheet that exists', () => {
    const ids = STAMPS.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
    const sheets = new Set(STAMP_SHEETS.map((s) => s.id));
    for (const s of STAMPS) expect(sheets.has(s.sheet)).toBe(true);
  });

  it('fills every sheet and puts one of its own stamps on its tab', () => {
    for (const sheet of STAMP_SHEETS) {
      const own = stampsOfSheet(sheet.id);
      // «Доставка» — поки дві служби; решта аркушів — щонайменше три марки
      expect(own.length).toBeGreaterThanOrEqual(2);
      // три в ряд, не більше трьох рядів — аркуш не гортається
      expect(own.length).toBeLessThanOrEqual(9);
      expect(own.map((s) => s.id)).toContain(sheet.cover);
    }
  });

  it('sorts the album: where to (travels), who delivers (delivery), postage by weight (sea, garden), special handling labels', () => {
    expect(STAMP_SHEETS.map((s) => s.id)).toEqual(['travel', 'service', 'sea', 'garden', 'special']);
    expect(stampsOfSheet('service').map((s) => s.id)).toEqual(['kotoposhta', 'ovidpost']);
    expect(stampsOfSheet('special').map((s) => s.id)).toEqual(['glass', 'cracked', 'umbrella', 'heavy', 'up', 'shade', 'notip', 'airmail', 'cocktail']);
    // куди — лише «Подорожі»; вагу оплачують лише «Море» й «Сад» (звична марка теж)
    for (const s of STAMPS) {
      expect(isDestination(s.id), s.id).toBe(s.sheet === 'travel');
      expect(isService(s.id), s.id).toBe(s.sheet === 'service');
      expect(isPostage(s.id), s.id).toBe(s.sheet === 'sea' || s.sheet === 'garden');
      // по одній на коробку — лише «куди» й «хто доставляє»
      expect(onePerBoxSheet(s.id), s.id).toBe(s.sheet === 'travel' || s.sheet === 'service' ? s.sheet : null);
    }
    expect(isPostage('no-such')).toBe(false);
    expect(isDestination('no-such')).toBe(false);
    expect(isService('no-such')).toBe(false);
    expect(onePerBoxSheet('no-such')).toBeNull();
  });

  it('keeps the usual stamp: the one that was always stuck on, at its usual place', () => {
    // звична марка — перша на «Морі» й оплачує 1 кг, як і решта марок «Моря»
    expect(stampsOfSheet('sea')[0].id).toBe(DEFAULT_STAMP_ID);
    expect(isPostage(DEFAULT_STAMP_ID)).toBe(true);
    expect(DEFAULT_PLACEMENT.id).toBe(DEFAULT_STAMP_ID);
    expect(stampById(DEFAULT_STAMP_ID)?.size).toEqual([0.19, 0.233]);
  });

  it('makes stamps a stamp’s size: they fit even the small box, a few side by side', () => {
    for (const s of STAMPS) {
      const [w, h] = s.size;
      expect(w).toBeGreaterThanOrEqual(0.1);
      expect(h).toBeGreaterThanOrEqual(0.1);
      expect(w).toBeLessThanOrEqual(0.32);
      expect(h).toBeLessThanOrEqual(0.3);
    }
  });

  it('names every stamp and sheet in both languages', () => {
    for (const m of [uk, en]) {
      for (const s of STAMPS) expect(m.parcel.stamps.names[s.id], `${s.id}`).toBeTruthy();
      for (const sh of STAMP_SHEETS) expect(m.parcel.stamps.sheets[sh.id]).toBeTruthy();
    }
  });

  it('draws onto a canvas sized by the stamp, and does not fail where there is no 2D context', () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    const texts = { post: 'ПОШТА', value: '1', airmail: 'АВІА', fragile: 'КРИХКЕ', up: 'ВЕРХ', care: 'ОБЕРЕЖНО', kg: 'кг', kotoposhta: 'котопошта' };
    const c = drawStamp('isle', texts);
    const d = stampById('isle')!;
    expect(c.width).toBe(Math.round(d.size[0] * STAMP_PX));
    expect(c.height).toBe(Math.round(d.size[1] * STAMP_PX));
    // невідома марка — звична
    expect(() => drawStamp('no-such', texts)).not.toThrow();
  });

  it('draws brand stickers denser, so the small service name stays sharp on the box', () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    const texts = { post: 'ПОШТА', value: '1', airmail: 'АВІА', fragile: 'КРИХКЕ', up: 'ВЕРХ', care: 'ОБЕРЕЖНО', kg: 'кг', kotoposhta: 'котопошта' };
    const d = stampById('kotoposhta')!;
    expect(d.shape).toBe('card');
    const c = drawStamp('kotoposhta', texts);
    expect(c.width).toBe(Math.round(d.size[0] * STAMP_PX * CARD_PX_SCALE));
    expect(c.height).toBe(Math.round(d.size[1] * STAMP_PX * CARD_PX_SCALE));
    // для коробки — окремий малюнок (кольори під світло сцени), альбом бере звичайний
    expect(stampCanvas('kotoposhta', texts, true)).not.toBe(stampCanvas('kotoposhta', texts));
    expect(stampCanvas('kotoposhta', texts)).toBe(stampCanvas('kotoposhta', texts));
  });

  it('names the cat post in the reader’s language: «котопошта», in English «catpost»', () => {
    expect(uk.parcel.stamps.kotoposhtaText).toBe('котопошта');
    expect(en.parcel.stamps.kotoposhtaText).toBe('catpost');
    expect(uk.parcel.stamps.names.kotoposhta).toBe('Котопошта');
    expect(en.parcel.stamps.names.kotoposhta).toBe('Catpost');
  });
});
