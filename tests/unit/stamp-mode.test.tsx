import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { STAMP_TURN, StampAlbum, StampKeys, StampStage } from '../../src/components/StampMode';
import type { StampCursor } from '../../src/components/shelf3d/ParcelBox3D';
import { I18nProvider } from '../../src/i18n';

const texts = { post: 'ПОШТА', value: '1 ₴', airmail: 'АВІА', fragile: 'КРИХКЕ', up: 'ВЕРХ', care: 'ОБЕРЕЖНО', kg: 'кг', kotoposhta: 'котопошта' };

// jsdom не знає PointerEvent — без нього в подію не потрапляють координати миші
if (typeof window !== 'undefined' && !('PointerEvent' in window)) {
  class PointerEventShim extends MouseEvent {
    pointerId: number;
    constructor(type: string, init: PointerEventInit = {}) {
      super(type, init);
      this.pointerId = init.pointerId ?? 1;
    }
  }
  (window as unknown as { PointerEvent: typeof PointerEventShim }).PointerEvent = PointerEventShim;
}

beforeEach(() => {
  localStorage.setItem('ovid_locale', 'uk');
  // jsdom не малює на полотні — мініатюри марок просто порожні
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const wrap = (ui: React.ReactElement) => render(<I18nProvider>{ui}</I18nProvider>);

function album(over: Partial<React.ComponentProps<typeof StampAlbum>> = {}) {
  const props = {
    sheet: 'travel' as const,
    onSheet: vi.fn(),
    held: null,
    onPick: vi.fn(),
    count: 1,
    max: 8,
    removing: false,
    onRemoving: vi.fn(),
    onDone: vi.fn(),
    texts,
    ...over,
  };
  wrap(<StampAlbum {...props} />);
  return props;
}

describe('stamp mode', () => {
  it('shows the stamps of a sheet; a click takes one in hand, the tabs switch sheets', () => {
    const p = album();
    expect(screen.getByRole('dialog')).toHaveTextContent('ПОСИЛКА · МАРКИ');
    expect(screen.getByRole('dialog')).toHaveTextContent('На коробці: 1 з 8');
    const options = screen.getAllByRole('option');
    expect(options.map((o) => o.getAttribute('title'))).toEqual(['Острівець', 'Маяк', 'Нічне місто', 'Захід сонця', 'Пляж']);
    for (const o of options) expect(o).not.toHaveClass('wide');
    fireEvent.click(screen.getByRole('option', { name: 'Марка «Маяк»' }));
    expect(p.onPick).toHaveBeenCalledWith('lighthouse');
    const tabs = screen.getAllByRole('tab');
    expect(tabs.map((t) => t.getAttribute('aria-label'))).toEqual(['Подорожі', 'Доставка', 'Море', 'Сад', 'Особливі']);
    expect(tabs[0]).toHaveAttribute('aria-selected', 'true');
    fireEvent.click(screen.getByRole('tab', { name: 'Особливі' }));
    expect(p.onSheet).toHaveBeenCalledWith('special');
  });

  it('on «Sea» and «Garden» tells how many stamps the weight still needs', () => {
    album({ sheet: 'sea', weight: { need: 3, paid: 1 } });
    expect(screen.getByRole('dialog')).toHaveTextContent('Посилка важить 3 кг — марок «Моря» й «Саду» 1 з 3. Одна марка — 1 кг.');
    expect(screen.getAllByRole('option')[0]).toHaveAttribute('title', 'Пошта книжок');
  });

  it('on «Travels» asks where the parcel goes; once chosen, that stamp is marked and the others are not taken', () => {
    album({ weight: { need: 3, paid: 1 } });
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent('Куди посилка — виберіть одну марку з «Подорожей».');
    expect(dialog).not.toHaveTextContent('Посилка важить');
    for (const o of screen.getAllByRole('option')) expect(o).toBeEnabled();
    cleanup();
    album({ destination: 'lighthouse' });
    expect(screen.getByRole('dialog')).toHaveTextContent('Куди: Маяк. Щоб змінити — зніміть цю марку з коробки.');
    for (const o of screen.getAllByRole('option')) expect(o).toBeDisabled();
    expect(screen.getByRole('option', { name: 'Марка «Маяк»' })).toHaveClass('chosen');
    cleanup();
    // інші аркуші вибір «Куди» не чіпає
    album({ sheet: 'sea', destination: 'lighthouse' });
    for (const o of screen.getAllByRole('option')) expect(o).toBeEnabled();
  });

  it('on «Delivery» asks who delivers it; once a service is on the box, the other services are not taken', () => {
    album({ sheet: 'service', destination: 'lighthouse', weight: { need: 3, paid: 1 } });
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent('Хто доставить — виберіть службу доставки.');
    expect(dialog).not.toHaveTextContent('Посилка важить');
    expect(screen.getAllByRole('option').map((o) => o.getAttribute('title'))).toEqual(['Котопошта', 'Овід · Пошта']);
    // фірмові наліпки — широкими картками на весь рядок, щоб знак служби було видно
    for (const o of screen.getAllByRole('option')) expect(o).toHaveClass('wide');
    for (const o of screen.getAllByRole('option')) expect(o).toBeEnabled();
    cleanup();
    album({ sheet: 'service', service: 'kotoposhta' });
    expect(screen.getByRole('dialog')).toHaveTextContent('Доставляє: Котопошта. Щоб змінити — зніміть наліпку з коробки.');
    expect(screen.getByRole('option', { name: 'Марка «Котопошта»' })).toHaveClass('chosen');
    for (const o of screen.getAllByRole('option')) expect(o).toBeDisabled();
    cleanup();
    // «Куди» від служби не залежить
    album({ service: 'kotoposhta' });
    for (const o of screen.getAllByRole('option')) expect(o).toBeEnabled();
  });

  it('marks the stamp in hand, and says when the box is full', () => {
    album({ held: 'isle' });
    expect(screen.getByRole('option', { name: 'Марка «Острівець»' })).toHaveAttribute('aria-selected', 'true');
    cleanup();
    album({ count: 8 });
    expect(screen.getByRole('dialog')).toHaveTextContent('Місця більше нема');
    for (const o of screen.getAllByRole('option')) expect(o).toBeDisabled();
  });

  it('switches taking stamps off and finishes', () => {
    const p = album();
    fireEvent.click(screen.getByRole('button', { name: 'Знімати' }));
    expect(p.onRemoving).toHaveBeenCalledWith(true);
    fireEvent.click(screen.getByRole('button', { name: 'Готово' }));
    expect(p.onDone).toHaveBeenCalledTimes(1);
    cleanup();
    album({ removing: true });
    expect(screen.getByRole('button', { name: 'Знімаю…' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('lists the keys of the mode', () => {
    wrap(<StampKeys />);
    expect(document.body).toHaveTextContent('наліпити марку');
    expect(document.body).toHaveTextContent('обернути марку');
    expect(document.body).toHaveTextContent('обернути коробку');
    expect(document.body).toHaveTextContent('відкласти марку');
    expect(document.body).toHaveTextContent('Esc');
  });

  it('hands clicks, the wheel and keys over the frame to the box', () => {
    const cursor = { current: { x: 0, y: 0, inside: false, held: null, removing: false, over: false, hot: false } as StampCursor };
    const onPress = vi.fn();
    const onTurn = vi.fn();
    const onTurnBox = vi.fn();
    const onEscape = vi.fn();
    const onToggleRemoving = vi.fn();
    const { container } = wrap(
      <StampStage
        cursor={cursor}
        held={null}
        texts={texts}
        onPress={onPress}
        onTurn={onTurn}
        onTurnBox={onTurnBox}
        onEscape={onEscape}
        onToggleRemoving={onToggleRemoving}
      />
    );
    const stage = container.querySelector('.stamp-stage')!;
    fireEvent.pointerMove(stage, { clientX: 300, clientY: 200 });
    expect(cursor.current).toMatchObject({ x: 300, y: 200, inside: true });
    fireEvent.pointerDown(stage, { clientX: 310, clientY: 210, button: 0 });
    expect(onPress).toHaveBeenLastCalledWith(310, 210, 0);
    fireEvent.pointerDown(stage, { clientX: 320, clientY: 220, button: 2 });
    expect(onPress).toHaveBeenLastCalledWith(320, 220, 2);
    fireEvent.pointerLeave(stage);
    expect(cursor.current.inside).toBe(false);
    // коліщатко крутить марку
    fireEvent.wheel(stage, { deltaY: 100 });
    expect(onTurn).toHaveBeenLastCalledWith(-STAMP_TURN);
    fireEvent.wheel(stage, { deltaY: -100 });
    expect(onTurn).toHaveBeenLastCalledWith(STAMP_TURN);
    // Q/E обертають саму коробку на чверть — по одному разу за натискання, не дзиґою
    fireEvent.keyDown(window, { key: 'q', code: 'KeyQ' });
    expect(onTurnBox).toHaveBeenLastCalledWith(-1);
    fireEvent.keyDown(window, { key: 'e', code: 'KeyE' });
    expect(onTurnBox).toHaveBeenLastCalledWith(1);
    fireEvent.keyDown(window, { key: 'e', code: 'KeyE', repeat: true });
    expect(onTurnBox).toHaveBeenCalledTimes(2);
    expect(onTurn).toHaveBeenCalledTimes(2);
    fireEvent.keyDown(window, { key: 'Delete', code: 'Delete' });
    expect(onToggleRemoving).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(window, { key: 'Escape', code: 'Escape' });
    expect(onEscape).toHaveBeenCalledTimes(1);
  });
});
