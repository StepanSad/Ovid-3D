import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { PANEL_EXIT_MS, useClosingRoot, usePresence } from '../../src/components/shelf3d/usePresence';
import { I18nProvider } from '../../src/i18n';
import { NoteCard, NotesPanel } from '../../src/components/shelf3d/NotesTools';
import { BookSearchPanel } from '../../src/components/shelf3d/ReadingTools';

function Probe({ value }: { value: string | null | false }) {
  const shown = usePresence(value, PANEL_EXIT_MS);
  return <div data-testid="probe">{shown.value === null ? '—' : `${shown.value}${shown.closing ? ' (closing)' : ''}`}</div>;
}

describe('usePresence', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  const probe = () => screen.getByTestId('probe').textContent;

  it('keeps a closed panel on screen while it fades, then removes it', () => {
    const { rerender } = render(<Probe value="пошук" />);
    expect(probe()).toBe('пошук');
    rerender(<Probe value={null} />);
    expect(probe()).toBe('пошук (closing)');
    act(() => {
      vi.advanceTimersByTime(PANEL_EXIT_MS - 20);
    });
    expect(probe()).toBe('пошук (closing)');
    act(() => {
      vi.advanceTimersByTime(40);
    });
    expect(probe()).toBe('—');
  });

  it('shows a new value at once, even in the middle of fading out', () => {
    const { rerender } = render(<Probe value="нотатка 1" />);
    rerender(<Probe value={null} />);
    act(() => {
      vi.advanceTimersByTime(PANEL_EXIT_MS / 2);
    });
    rerender(<Probe value="нотатка 2" />);
    expect(probe()).toBe('нотатка 2');
    // таймер зникання старої більше не діє
    act(() => {
      vi.advanceTimersByTime(PANEL_EXIT_MS * 2);
    });
    expect(probe()).toBe('нотатка 2');
  });

  it('treats false like nothing and never shows what was never open', () => {
    const { rerender } = render(<Probe value={false} />);
    expect(probe()).toBe('—');
    rerender(<Probe value={null} />);
    expect(probe()).toBe('—');
  });
});

function Field({ closing, outer }: { closing: boolean; outer?: React.Ref<HTMLDivElement> }) {
  const ref = useClosingRoot<HTMLDivElement>(closing, outer);
  return (
    <div ref={ref} data-testid="root">
      <input aria-label="запит" />
    </div>
  );
}

describe('useClosingRoot', () => {
  afterEach(() => cleanup());

  it('takes the focus off a panel that starts closing, so keys turn pages again', () => {
    const { rerender } = render(<Field closing={false} />);
    const input = screen.getByRole('textbox');
    input.focus();
    expect(input).toHaveFocus();
    rerender(<Field closing />);
    expect(input).not.toHaveFocus();
  });

  it('passes the node on to an outer ref and lets go of it', () => {
    const outer = React.createRef<HTMLDivElement>();
    const { rerender } = render(<Field closing={false} outer={outer} />);
    expect(outer.current).toBe(screen.getByTestId('root'));
    rerender(<Field closing outer={undefined} />);
    expect(outer.current).toBeNull();
  });
});

describe('closing panels', () => {
  beforeEach(() => localStorage.setItem('ovid_locale', 'uk'));
  afterEach(() => cleanup());

  it('marks the search drawer, the notes drawer and the note card as closing', () => {
    render(
      <I18nProvider>
        <BookSearchPanel
          pages={[]}
          query=""
          onQueryChange={() => {}}
          onJump={() => {}}
          onHighlights={() => {}}
          onClose={() => {}}
          focusToken={0}
          closing
        />
        <NotesPanel annotations={[]} quoteOf={() => ''} onJump={() => {}} onExport={() => {}} onClose={() => {}} closing />
        <NoteCard quote="біля вогню" initial="" isNew color="#2e7d4f" onSave={() => {}} onClose={() => {}} closing />
      </I18nProvider>
    );
    // зникаючі панелі сховані від читачів екрана й не ловлять мишу (pointer-events — у CSS .closing)
    expect(screen.queryAllByRole('dialog')).toHaveLength(0);
    const dialogs = screen.getAllByRole('dialog', { hidden: true });
    expect(dialogs).toHaveLength(3);
    for (const d of dialogs) expect(d).toHaveClass('closing');
  });

  it('lets go of the focus when the note card it was typed into closes', () => {
    const card = (closing: boolean) => (
      <I18nProvider>
        <NoteCard quote="біля вогню" initial="" isNew color="#2e7d4f" onSave={() => {}} onClose={() => {}} closing={closing} />
      </I18nProvider>
    );
    const { rerender } = render(card(false));
    const area = screen.getByRole('textbox');
    expect(area).toHaveFocus();
    rerender(card(true));
    expect(area).not.toHaveFocus();
    expect(screen.getByRole('dialog', { hidden: true })).toHaveClass('closing');
  });
});
