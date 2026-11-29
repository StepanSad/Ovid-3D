import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useAutoHide } from '../../src/components/shelf3d/useAutoHide';

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('useAutoHide', () => {
  it('is visible when reading starts and hides itself after the delay', () => {
    const { result } = renderHook(() => useAutoHide(true, 20000, 'book-a'));
    expect(result.current.visible).toBe(true);
    act(() => vi.advanceTimersByTime(19999));
    expect(result.current.visible).toBe(true);
    act(() => vi.advanceTimersByTime(1));
    expect(result.current.visible).toBe(false);
  });

  it('hides at once on request and comes back on show, with a fresh countdown', () => {
    const { result } = renderHook(() => useAutoHide(true, 20000, 'book-a'));
    act(() => result.current.hide());
    expect(result.current.visible).toBe(false);
    act(() => result.current.show());
    expect(result.current.visible).toBe(true);
    act(() => vi.advanceTimersByTime(15000));
    act(() => result.current.show()); // ще раз «↑»: відлік знову з нуля
    act(() => vi.advanceTimersByTime(15000));
    expect(result.current.visible).toBe(true);
    act(() => vi.advanceTimersByTime(5000));
    expect(result.current.visible).toBe(false);
  });

  it('does not hide while held, and counts the full delay again once released', () => {
    const { result } = renderHook(() => useAutoHide(true, 20000, 'book-a'));
    act(() => result.current.setHeld(true));
    act(() => vi.advanceTimersByTime(60000));
    expect(result.current.visible).toBe(true);
    act(() => result.current.setHeld(false));
    act(() => vi.advanceTimersByTime(19999));
    expect(result.current.visible).toBe(true);
    act(() => vi.advanceTimersByTime(1));
    expect(result.current.visible).toBe(false);
  });

  it('shows again for the next book and stays put while not reading', () => {
    const { result, rerender } = renderHook(({ active, book }) => useAutoHide(active, 20000, book), {
      initialProps: { active: true, book: 'book-a' },
    });
    act(() => result.current.hide());
    rerender({ active: true, book: 'book-b' });
    expect(result.current.visible).toBe(true);
    rerender({ active: false, book: 'book-b' });
    act(() => vi.advanceTimersByTime(60000));
    expect(result.current.visible).toBe(true);
  });
});
