import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ParcelSlip } from '../../src/components/ParcelSlip';
import { I18nProvider } from '../../src/i18n';

beforeEach(() => localStorage.setItem('ovid_locale', 'uk'));
afterEach(() => cleanup());

const wrap = (ui: React.ReactElement) => render(<I18nProvider>{ui}</I18nProvider>);
const books = [
  { uuid: 'a', title: 'Учень убивці', author: 'Робін Гобб' },
  { uuid: 'b', title: 'Найкраще подавати холодною', author: 'Джо Аберкромбі' },
];

describe('parcel slip', () => {
  it('lists what is in the box; × takes a book out; «Завершити» only when the box is not empty', () => {
    const onTake = vi.fn();
    const onFinish = vi.fn();
    const { rerender } = wrap(<ParcelSlip view={{ mode: 'pack', books }} onTake={onTake} onFinish={onFinish} />);
    const slip = screen.getByRole('dialog');
    expect(slip).toHaveTextContent('ПОСИЛКА · ПОДІЛИТИСЬ');
    expect(slip).toHaveTextContent('2 книжки');
    fireEvent.click(screen.getByRole('button', { name: 'Вийняти «Учень убивці»' }));
    expect(onTake).toHaveBeenCalledWith('a');
    fireEvent.click(screen.getByRole('button', { name: 'Завершити' }));
    expect(onFinish).toHaveBeenCalledTimes(1);

    rerender(
      <I18nProvider>
        <ParcelSlip view={{ mode: 'pack', books: [] }} onFinish={onFinish} />
      </I18nProvider>
    );
    expect(screen.getByRole('dialog')).toHaveTextContent('Коробка поки порожня.');
    expect(screen.getByRole('button', { name: 'Завершити' })).toBeDisabled();
  });

  it('says when the books do not fit and a bigger box is coming', () => {
    const { rerender } = wrap(<ParcelSlip view={{ mode: 'seal' }} />);
    expect(screen.getByRole('status')).toHaveTextContent('Заклеюємо коробку…');
    rerender(
      <I18nProvider>
        <ParcelSlip view={{ mode: 'seal', bigger: true }} />
      </I18nProvider>
    );
    expect(screen.getByRole('status')).toHaveTextContent('Не влазить — беремо більшу коробку…');
  });

  it('says what the parcel weighs and sends it only when the weight is paid with «Sea» and «Garden» stamps (1 stamp = 1 kg)', () => {
    const onSend = vi.fn();
    const { rerender } = wrap(<ParcelSlip view={{ mode: 'address', to: 'Оля', withNotes: false, busy: false, weight: 3, paid: 1 }} onSend={onSend} />);
    const slip = screen.getByRole('dialog');
    expect(slip).toHaveTextContent('ВАГА 3 кг');
    expect(slip).toHaveTextContent('бракує марок: 2');
    expect(screen.getByRole('button', { name: 'Надіслати' })).toBeDisabled();
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter' });
    expect(onSend).not.toHaveBeenCalled();
    rerender(
      <I18nProvider>
        <ParcelSlip view={{ mode: 'address', to: 'Оля', withNotes: false, busy: false, weight: 3, paid: 3 }} onSend={onSend} />
      </I18nProvider>
    );
    expect(screen.getByRole('dialog')).toHaveTextContent('вагу оплачено ✓');
    fireEvent.click(screen.getByRole('button', { name: 'Надіслати' }));
    expect(onSend).toHaveBeenCalledTimes(1);
  });

  it('says where the parcel goes and who delivers it: the «Travels» and «Delivery» stickers, or which to put on', () => {
    const { rerender } = wrap(<ParcelSlip view={{ mode: 'address', to: 'Оля', withNotes: false, busy: false, destination: null, service: null }} />);
    expect(screen.getByRole('dialog')).toHaveTextContent('КУДИ марка з «Подорожей»');
    expect(screen.getByRole('dialog')).toHaveTextContent('ДОСТАВКА наліпка з «Доставки»');
    rerender(
      <I18nProvider>
        <ParcelSlip view={{ mode: 'address', to: 'Оля', withNotes: false, busy: false, destination: 'lighthouse', service: 'kotoposhta' }} />
      </I18nProvider>
    );
    expect(screen.getByRole('dialog')).toHaveTextContent('КУДИ Маяк');
    expect(screen.getByRole('dialog')).toHaveTextContent('ДОСТАВКА Котопошта');
    rerender(
      <I18nProvider>
        <ParcelSlip view={{ mode: 'receive', to: 'Оля', withNotes: false, books, destination: 'isle', service: 'ovidpost' }} />
      </I18nProvider>
    );
    expect(screen.getByRole('dialog')).toHaveTextContent('КУДИ Острівець');
    expect(screen.getByRole('dialog')).toHaveTextContent('ДОСТАВКА Овід · Пошта');
  });

  it('offers to put stamps on the closed box', () => {
    const onStamps = vi.fn();
    wrap(<ParcelSlip view={{ mode: 'address', to: 'Оля', withNotes: false, busy: false }} onStamps={onStamps} />);
    fireEvent.click(screen.getByRole('button', { name: 'Наліпити марки…' }));
    expect(onStamps).toHaveBeenCalledTimes(1);
  });

  it('asks who it is for and whether to put my notes in, then sends', () => {
    const onTo = vi.fn();
    const onWithNotes = vi.fn();
    const onSend = vi.fn();
    wrap(<ParcelSlip view={{ mode: 'address', to: 'Оля', withNotes: false, busy: false }} onTo={onTo} onWithNotes={onWithNotes} onSend={onSend} />);
    const input = screen.getByPlaceholderText('Ім’я друга') as HTMLInputElement;
    expect(input.value).toBe('Оля');
    expect(document.activeElement).toBe(input);
    fireEvent.change(input, { target: { value: 'Оля К.' } });
    expect(onTo).toHaveBeenCalledWith('Оля К.');
    expect(screen.getByRole('radio', { name: 'Не класти' })).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(screen.getByRole('radio', { name: 'Покласти' }));
    expect(onWithNotes).toHaveBeenCalledWith(true);
    fireEvent.keyDown(input, { key: 'Enter' });
    fireEvent.click(screen.getByRole('button', { name: 'Надіслати' }));
    expect(onSend).toHaveBeenCalledTimes(2);
  });

  it('shows a received parcel: to whom, what is inside and what is already on the shelf', () => {
    const onUnpack = vi.fn();
    wrap(<ParcelSlip view={{ mode: 'receive', to: 'Оля', withNotes: false, books: [{ ...books[0], have: true }, books[1]] }} onUnpack={onUnpack} />);
    const slip = screen.getByRole('dialog');
    expect(slip).toHaveTextContent('ПОСИЛКА · ОТРИМАННЯ');
    expect(slip).toHaveTextContent('Кому: Оля');
    expect(slip).toHaveTextContent('уже є');
    fireEvent.click(screen.getByRole('button', { name: 'Розпакувати' }));
    expect(onUnpack).toHaveBeenCalledTimes(1);
  });

  it('says what went wrong while receiving, under the receiving header', () => {
    const onClose = vi.fn();
    wrap(<ParcelSlip view={{ mode: 'error', message: 'Це не посилка Ovid.', receiving: true }} onClose={onClose} />);
    expect(screen.getByRole('dialog')).toHaveTextContent('ПОСИЛКА · ОТРИМАННЯ');
    expect(screen.getByRole('alert')).toHaveTextContent('Це не посилка Ovid.');
    fireEvent.click(screen.getByRole('button', { name: 'Зрозуміло' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
