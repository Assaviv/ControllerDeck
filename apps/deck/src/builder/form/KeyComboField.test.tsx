// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { KeyComboField } from './KeyComboField';

const PC = 'Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0';
const PHONE = 'Mozilla/5.0 (Linux; Android 15; Pixel 8) Chrome/159 Mobile Safari/537.36';

/** A browser with this user agent that does (not) report a mouse. */
function show(agent: string, mouse: boolean) {
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(agent);
  vi.stubGlobal('matchMedia', () => ({ matches: mouse }));
  const onChange = vi.fn();
  render(<KeyComboField value="Ctrl+Shift+F12" onChange={onChange} />);
  return onChange;
}
const record = () => screen.queryByRole('button', { name: 'Record from my keyboard' });

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('Record from my keyboard', () => {
  it('records on a PC, also when the browser reports no mouse', () => {
    const onChange = show(PC, false);
    fireEvent.click(record()!);
    fireEvent.keyDown(window, { code: 'AltLeft', altKey: true });
    fireEvent.keyDown(window, { code: 'ArrowLeft', altKey: true });
    expect(onChange).toHaveBeenCalledExactlyOnceWith('Alt+Left');
  });

  it('records a shortcut whose key press the browser kept for itself', () => {
    const onChange = show(PC, true);
    fireEvent.click(record()!);
    fireEvent.keyUp(window, { code: 'Enter' }); // the Enter that pressed the button
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.keyDown(window, { code: 'AltLeft', altKey: true });
    fireEvent.keyUp(window, { code: 'ArrowRight', altKey: true });
    fireEvent.keyUp(window, { code: 'AltLeft' });
    expect(onChange).toHaveBeenCalledExactlyOnceWith('Alt+Right');
  });

  it('is offered on a phone only with a mouse', () => {
    show(PHONE, false);
    expect(record()).toBeNull();
    cleanup();
    show(PHONE, true);
    expect(record()).not.toBeNull();
  });
});
