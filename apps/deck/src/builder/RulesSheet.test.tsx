// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import { useState } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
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
    { id: 'home', name: 'Home', pages: [page('h1')] },
    { id: 'dev', name: 'Dev', pages: [page('d1')] },
  ],
  contextRules: [],
  settings: {},
};

let latest: Config = start;
function Harness() {
  const [draft, setDraft] = useState(start);
  const onDraft = (next: Config) => {
    latest = next;
    setDraft(next);
  };
  return <RulesSheet draft={draft} onDraft={onDraft} currentPageId="h1" onClose={() => {}} />;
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

    fireEvent.change(screen.getByLabelText('Show page'), { target: { value: 'd1' } });
    fireEvent.change(screen.getByLabelText('Title pattern (optional)'), {
      target: { value: '([' },
    });
    expect(latest.contextRules[0]).toEqual({
      match: { wmClass: 'Code', titleRegex: '([' },
      pageId: 'd1',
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
});
