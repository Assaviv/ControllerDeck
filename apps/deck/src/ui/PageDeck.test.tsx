// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { Page } from '@controllerdeck/protocol';

vi.mock('../net/socket', () => ({ socket: { invokeTile: vi.fn() } }));
vi.mock('idb-keyval', () => ({ get: async () => undefined, set: async () => {} }));
const { PageDeck, isDeckPressed } = await import('./PageDeck');

const page = (id: string): Page => ({ id, name: id, grid: { cols: 2, rows: 2 }, tiles: [] });
const pages = [page('one'), page('two'), page('three')];

afterEach(cleanup);

function swipe(el: Element, dx: number, dy = 0) {
  fireEvent.pointerDown(el, { clientX: 200, clientY: 300, isPrimary: true, pointerId: 1 });
  fireEvent.pointerMove(el, { clientX: 200 + dx / 2, clientY: 300 + dy / 2, pointerId: 1 });
  fireEvent.pointerMove(el, { clientX: 200 + dx, clientY: 300 + dy, pointerId: 1 });
  fireEvent.pointerUp(el, { clientX: 200 + dx, clientY: 300 + dy, pointerId: 1 });
}

describe('PageDeck', () => {
  it('swipes to the next and previous page, shows dots, ignores vertical drags', () => {
    const onIndex = vi.fn();
    render(
      <PageDeck
        pages={pages}
        index={1}
        onIndex={onIndex}
        render={(p) => <button>{p.name}</button>}
      />,
    );
    const strip = screen.getByTestId('page-strip').parentElement!;
    // happy-dom has no layout: give the deck a width so the swipe threshold is real.
    Object.defineProperty(strip, 'clientWidth', { value: 400 });
    expect(screen.getByRole('status').getAttribute('aria-label')).toBe('Page 2 of 3');

    swipe(strip, -150);
    expect(onIndex).toHaveBeenLastCalledWith(2);
    swipe(strip, 150);
    expect(onIndex).toHaveBeenLastCalledWith(0);
    onIndex.mockClear();
    swipe(strip, 30, 200); // mostly vertical
    swipe(strip, -40); // too short
    expect(onIndex).not.toHaveBeenCalled();
  });

  it('a single page has no dots and no swipe', () => {
    const onIndex = vi.fn();
    render(<PageDeck pages={[page('solo')]} index={0} onIndex={onIndex} render={() => null} />);
    expect(screen.queryByRole('status')).toBeNull();
    swipe(screen.getByTestId('page-strip').parentElement!, -300);
    expect(onIndex).not.toHaveBeenCalled();
  });

  it('commits relative to the page shown at pointerdown, even if the index changes mid-swipe', () => {
    const onIndex = vi.fn();
    const deck = (index: number) => (
      <PageDeck pages={pages} index={index} onIndex={onIndex} render={(p) => <b>{p.name}</b>} />
    );
    const { rerender } = render(deck(0));
    const strip = screen.getByTestId('page-strip');
    const el = strip.parentElement!;
    Object.defineProperty(el, 'clientWidth', { value: 400 });
    fireEvent.pointerDown(el, { clientX: 200, clientY: 300, isPrimary: true, pointerId: 1 });
    expect(isDeckPressed()).toBe(true);
    fireEvent.pointerMove(el, { clientX: 100, clientY: 300, pointerId: 1 });
    // The strip follows the finger without re-rendering (written to the DOM directly).
    expect(strip.style.transform).toContain('-100px');
    rerender(deck(1)); // e.g. another device / auto-switch moved the page meanwhile
    fireEvent.pointerUp(el, { clientX: 50, clientY: 300, isPrimary: true, pointerId: 1 });
    expect(onIndex).toHaveBeenCalledExactlyOnceWith(1); // not 2
    expect(isDeckPressed()).toBe(false);
  });

  it('snaps back when the pointer is lost (mouse released outside the window)', () => {
    const onIndex = vi.fn();
    render(<PageDeck pages={pages} index={1} onIndex={onIndex} render={() => null} />);
    const strip = screen.getByTestId('page-strip');
    const el = strip.parentElement!;
    fireEvent.pointerDown(el, { clientX: 200, clientY: 300, isPrimary: true, pointerId: 1 });
    fireEvent.pointerMove(el, { clientX: 120, clientY: 300, pointerId: 1 });
    fireEvent.lostPointerCapture(el, { clientX: 0, clientY: 300, isPrimary: true, pointerId: 1 });
    expect(strip.style.transform).toBe('translateX(calc(-100% + 0px))');
    expect(onIndex).not.toHaveBeenCalled();
    expect(isDeckPressed()).toBe(false);
  });

  it('a touch swipe that starts on a tile still turns the page (the tile losing capture is ignored)', () => {
    const onIndex = vi.fn();
    render(
      <PageDeck
        pages={pages}
        index={1}
        onIndex={onIndex}
        render={(p) => <button>{p.name}</button>}
      />,
    );
    const el = screen.getByTestId('page-strip').parentElement!;
    Object.defineProperty(el, 'clientWidth', { value: 400 });
    const tile = screen.getByText('two');
    fireEvent.pointerDown(tile, { clientX: 200, clientY: 300, isPrimary: true, pointerId: 1 });
    fireEvent.pointerMove(tile, { clientX: 150, clientY: 300, pointerId: 1 });
    // Android: the finger was implicitly captured by the tile; the deck taking it over fires
    // lostpointercapture on the tile, which bubbles to the deck.
    fireEvent.lostPointerCapture(tile, {
      clientX: 150,
      clientY: 300,
      isPrimary: true,
      pointerId: 1,
    });
    fireEvent.pointerMove(el, { clientX: 50, clientY: 300, pointerId: 1 });
    fireEvent.pointerUp(el, { clientX: 50, clientY: 300, isPrimary: true, pointerId: 1 });
    expect(onIndex).toHaveBeenCalledExactlyOnceWith(2);
  });

  it('shows a hint beside the dots, also with a single page', () => {
    const { rerender } = render(
      <PageDeck
        pages={pages}
        index={0}
        onIndex={() => {}}
        render={() => null}
        hint={<span role="note" aria-label="auto" />}
      />,
    );
    expect(screen.getByRole('note')).toBeTruthy();
    expect(screen.getByRole('status')).toBeTruthy();
    rerender(
      <PageDeck
        pages={[page('one')]}
        index={0}
        onIndex={() => {}}
        render={() => null}
        hint={<span role="note" aria-label="auto" />}
      />,
    );
    expect(screen.getByRole('note')).toBeTruthy();
    expect(screen.queryByRole('status')).toBeNull();
    rerender(
      <PageDeck pages={pages} index={0} onIndex={() => {}} render={() => null} hint={null} />,
    );
    expect(screen.queryByRole('note')).toBeNull();
  });
});
