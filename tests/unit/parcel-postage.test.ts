import { describe, expect, it } from 'vitest';
import { bookWeightKg, destinationOf, pagesFromSpine, parcelWeightKg, serviceOf, weightPaid } from '../../src/components/shelf3d/parcelPostage';

describe('parcel weight and postage by weight', () => {
  it('weighs a book by its pages: a cover plus a gram a page', () => {
    expect(bookWeightKg({ pageCount: 300 })).toBeCloseTo(0.42);
    expect(bookWeightKg({ pageCount: 1000 })).toBeCloseTo(1.12);
    // сторінок не знаємо — за товщиною корінця (як полиця рахує товщину зі сторінок)
    expect(pagesFromSpine(0.28)).toBeCloseTo(1000);
    expect(bookWeightKg({ spineRatio: 0.28 })).toBeCloseTo(1.12);
    // нічого не знаємо — звичайна книжка
    expect(bookWeightKg({})).toBeGreaterThan(0.3);
    expect(bookWeightKg({})).toBeLessThan(1);
  });

  it('weighs the parcel in whole kilograms up, like the post office, never less than 1 kg', () => {
    expect(parcelWeightKg([{ pageCount: 200 }])).toBe(1);
    expect(parcelWeightKg([{ pageCount: 400 }, { pageCount: 400 }])).toBe(2);
    expect(parcelWeightKg([{ pageCount: 1000 }, { pageCount: 1000 }, { pageCount: 1000 }])).toBe(4);
    expect(parcelWeightKg([])).toBe(1);
  });

  it('counts kilograms paid: every «Sea» and «Garden» stamp is 1 kg (the usual one too); travels and special labels do not pay', () => {
    expect(weightPaid([{ id: 'book' }, { id: 'sail' }, { id: 'isle' }, { id: 'tulip' }, { id: 'glass' }, { id: 'heavy' }, { id: 'kotoposhta' }])).toBe(3);
    expect(weightPaid([{ id: 'no-such' }])).toBe(0);
    expect(weightPaid([])).toBe(0);
  });

  it('knows where the parcel goes: the «Travels» stamp on the box', () => {
    expect(destinationOf([{ id: 'book' }, { id: 'lighthouse' }])).toBe('lighthouse');
    expect(destinationOf([{ id: 'book' }, { id: 'glass' }])).toBeNull();
    expect(destinationOf([])).toBeNull();
  });

  it('knows who delivers it: the «Delivery» sticker on the box', () => {
    expect(serviceOf([{ id: 'book' }, { id: 'lighthouse' }, { id: 'kotoposhta' }])).toBe('kotoposhta');
    expect(serviceOf([{ id: 'ovidpost' }])).toBe('ovidpost');
    expect(serviceOf([{ id: 'book' }, { id: 'lighthouse' }])).toBeNull();
    expect(serviceOf([])).toBeNull();
  });
});
