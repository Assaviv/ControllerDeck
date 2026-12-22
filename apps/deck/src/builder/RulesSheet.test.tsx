// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useState } from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { Config } from '@controllerdeck/protocol';
import { focusStore } from '../state/focus';
import { RulesSheet } from './RulesSheet';

const page = (id: string) => ({
  id,
  name: id.toUpperCase(),
  grid: { cols: 1, rows: 1 },
  tiles: [],
});
const start: Config = {
  version: 1,
  rev: 1,
  activeProfileId: 'home',
  profiles: [
    { id: 'home', name: 'Home', pages: [page('h1'), page('h2')] },
    { id: 'dev', name: 'Dev', pages: [page('d1')] },
  ],
  contextRules: [],
  settings: {},
};

let latest: Config = start;
function Harness(props: { onClose?: () => void }) {
  const [draft, setDraft] = useState(start);
  const onDraft = (next: Config) => {
    latest = next;
    setDraft(next);
  };
  return (
    <RulesSheet
      draft={draft}
      onDraft={onDraft}
      currentPageId="h1"
      onClose={props.onClose ?? (() => {})}
    />
  );
}

afterEach(cleanup);

describe('RulesSheet', () => {
  it('adds a rule for the focused window, edits it and flags a bad pattern', () => {
    act(() =>
      focusStore.getState().receive({
        type: 'context',
        shellAvailable: true,
        window: {
          id: '1',
          wmClass: 'Code',
          appId: 'code.desktop',
          appName: 'Visual Studio Code',
          title: 'main.ts',
          workspace: 0,
        },
      }),
    );
    render(<Harness />);
    expect(screen.getByText('No rules yet.')).toBeTruthy();
    fireEvent.click(screen.getByText('Add rule for Visual Studio Code'));
    expect(latest.contextRules).toEqual([{ match: { wmClass: 'Code' }, pageId: 'h1' }]);
    expect(screen.getByText('Matches the focused window')).toBeTruthy();

    fireEvent.change(screen.getByLabelText('Show page'), { target: { value: 'h2' } });
    fireEvent.change(screen.getByLabelText('Title pattern (optional)'), {
      target: { value: '([' },
    });
    expect(latest.contextRules[0]).toEqual({
      match: { wmClass: 'Code', titleRegex: '([' },
      pageId: 'h2',
    });
    expect(screen.getByRole('alert').textContent).toMatch(/not a valid regular expression/);

    // Emptying the app leaves the pattern; emptying both asks for one.
    fireEvent.change(screen.getByLabelText('App (wmClass or app id)'), { target: { value: '' } });
    fireEvent.change(screen.getByLabelText('Title pattern (optional)'), { target: { value: '' } });
    expect(screen.getByRole('alert').textContent).toMatch(/Needs an app or a title pattern/);
    fireEvent.click(screen.getByLabelText('Use current window'));
    expect(latest.contextRules[0]?.match).toEqual({ wmClass: 'Code' });

    fireEvent.click(screen.getByLabelText('Delete rule 1'));
    expect(latest.contextRules).toEqual([]);
  });

  it("lists and offers only the edited profile's rules and pages", () => {
    const contextRules = [
      { match: { wmClass: 'other-profile' }, pageId: 'd1' },
      { match: { wmClass: 'mine' }, pageId: 'h1' },
    ];
    const onDraft = vi.fn();
    render(
      <RulesSheet
        draft={{ ...start, contextRules }}
        onDraft={onDraft}
        currentPageId="h1"
        onClose={() => {}}
      />,
    );
    expect(screen.getAllByTestId('context-rule')).toHaveLength(1);
    expect(screen.getByDisplayValue('mine')).toBeTruthy();
    const options = within(screen.getByLabelText('Show page')).getAllByRole('option');
    expect(options.map((o) => o.textContent)).toEqual(['H1', 'H2']);
    fireEvent.click(screen.getByLabelText('Delete rule 1'));
    expect(onDraft.mock.lastCall![0].contextRules).toEqual([contextRules[0]]);
  });

  it('always offers a way out: a ✕ in the header and Done next to how saving works', () => {
    const onClose = vi.fn();
    render(<Harness onClose={onClose} />);
    // Add a few rules so the list is long; the controls live outside the scrolling body.
    for (let i = 0; i < 4; i++) fireEvent.click(screen.getByRole('button', { name: /^Add rule/ }));
    const dialog = screen.getByRole('dialog', { name: 'Auto-switch rules' });
    const done = screen.getByRole('button', { name: 'Done' });
    const close = screen.getByRole('button', { name: 'Close' });
    expect(dialog.contains(done) && dialog.contains(close)).toBe(true);
    expect(done.closest('footer')).toBeTruthy();
    expect(close.closest('header')).toBeTruthy();
    expect(done.closest('footer')!.textContent).toMatch(/Save in the edit bar/);
    fireEvent.click(done);
    fireEvent.click(close);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(3);
  });

  it('keeps each rule card (and its fields) with its rule when reordering', () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: /^Add rule/ }));
    fireEvent.click(screen.getByRole('button', { name: /^Add rule/ }));
    const [first, second] = screen.getAllByTestId('context-rule');
    fireEvent.click(screen.getByLabelText('Move rule 1 down'));
    const after = screen.getAllByTestId('context-rule');
    expect(after[0]).toBe(second);
    expect(after[1]).toBe(first);
  });

  it('shows why a slow title pattern is refused', () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: /^Add rule/ }));
    fireEvent.change(screen.getAllByLabelText('Title pattern (optional)')[0]!, {
      target: { value: '(a+)+$' },
    });
    expect(screen.getByRole('alert').textContent).toMatch(/Nested repeats/);
  });

  it('sets what happens when no rule matches (default: go back)', () => {
    render(<Harness />);
    const group = screen.getByRole('radiogroup', { name: 'When no rule matches' });
    const radio = (name: string) => within(group).getByRole('radio', { name });
    expect(radio('Go back').getAttribute('aria-checked')).toBe('true');
    expect(screen.getByText(/before a rule switched it/)).toBeTruthy();
    expect(screen.queryByLabelText('Fallback page')).toBeNull();

    fireEvent.click(radio('Go to page'));
    const own = () => latest.profiles[0]!.contextFallback;
    expect(own()).toEqual({ mode: 'page', pageId: 'h1' });
    fireEvent.change(screen.getByLabelText('Fallback page'), { target: { value: 'h2' } });
    expect(own()).toEqual({ mode: 'page', pageId: 'h2' });

    fireEvent.click(radio('Stay'));
    expect(own()).toEqual({ mode: 'stay' });
    expect(latest.profiles[1]!.contextFallback).toBeUndefined();
    expect(screen.queryByLabelText('Fallback page')).toBeNull();
  });
});
