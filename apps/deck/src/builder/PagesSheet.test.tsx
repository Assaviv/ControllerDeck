// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { Config } from '@controllerdeck/protocol';
import { PagesSheet } from './PagesSheet';

const draft: Config = {
  version: 1,
  rev: 1,
  activeProfileId: 'home',
  profiles: [
    {
      id: 'home',
      name: 'Home',
      pages: [
        {
          id: 'h1',
          name: 'Main',
          grid: { cols: 2, rows: 2 },
          tiles: [
            {
              id: 'go',
              type: 'button',
              pos: { x: 0, y: 0, w: 1, h: 1 },
              props: {},
              action: { connector: 'flow.page', params: { pageId: 'h2' } },
            },
          ],
        },
        { id: 'h2', name: 'More', grid: { cols: 2, rows: 2 }, tiles: [] },
      ],
    },
    {
      id: 'dev',
      name: 'Dev',
      pages: [{ id: 'd1', name: 'D', grid: { cols: 1, rows: 1 }, tiles: [] }],
    },
  ],
  contextRules: [],
  settings: {},
};

afterEach(cleanup);

function setup(profileId = 'home') {
  const onDraft = vi.fn();
  const onShowProfile = vi.fn();
  const onClose = vi.fn();
  render(
    <PagesSheet
      draft={draft}
      onDraft={onDraft}
      profileId={profileId}
      currentPageId="h1"
      onShowPage={() => {}}
      onShowProfile={onShowProfile}
      onPageSettings={() => {}}
      onRules={() => {}}
      onClose={onClose}
    />,
  );
  return { onDraft, onShowProfile, onClose };
}

describe('PagesSheet', () => {
  it('a profile chip only switches what this phone shows (the draft is untouched)', () => {
    const s = setup();
    fireEvent.click(screen.getByRole('radio', { name: /Dev/ }));
    expect(s.onShowProfile).toHaveBeenCalledWith('dev');
    expect(s.onDraft).not.toHaveBeenCalled();
  });

  it('can make the shown profile the default for new phones', () => {
    const s = setup('dev');
    expect(screen.getByRole('radio', { name: /Dev/ }).getAttribute('aria-checked')).toBe('true');
    fireEvent.click(screen.getByText('Make Dev the default for new phones'));
    expect(s.onDraft).toHaveBeenCalledWith(expect.objectContaining({ activeProfileId: 'dev' }));
  });

  it('says when a deleted page leaves "Go to page" buttons pointing nowhere', () => {
    setup();
    fireEvent.click(screen.getByLabelText('Delete More'));
    expect(screen.getByRole('alert').textContent).toMatch(/1 “Go to page” button opened this page/);
  });

  it('has a Close button in the header and Done in the footer', () => {
    const s = setup();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(s.onClose).toHaveBeenCalledTimes(2);
  });
});
