import { useState } from 'react';
import { ArrowDown, ArrowUp, Copy, Plus, Ruler, Trash2, Wand2 } from 'lucide-react';
import type { Config } from '@controllerdeck/protocol';
import { Sheet } from './Sheet';
import { inputCls } from './form/ui';
import {
  addPage,
  addProfile,
  deletePage,
  deleteProfile,
  duplicatePage,
  duplicateProfile,
  movePage,
  renameProfile,
  setActiveProfile,
} from './pages';

const iconBtn = 'rounded-lg bg-slate-800 p-2 disabled:opacity-30';

/** Profile name field: applied as you type, ignored while empty. */
function ProfileName(props: { name: string; onRename: (name: string) => void }) {
  const [value, setValue] = useState(props.name);
  return (
    <input
      aria-label="Profile name"
      className={`${inputCls} flex-1`}
      maxLength={64}
      value={value}
      onChange={(e) => {
        setValue(e.target.value);
        if (e.target.value.trim()) props.onRename(e.target.value);
      }}
    />
  );
}

/**
 * Edit mode: the active profile's pages (open, reorder, duplicate, delete, add) and the
 * profiles (switch, rename, add, duplicate, delete). Changes go to the draft; Save in the
 * edit bar writes them.
 */
export function PagesSheet(props: {
  draft: Config;
  onDraft: (next: Config) => void;
  currentPageId: string;
  /** Show this page in the editor. */
  onShowPage: (profileId: string, pageId: string) => void;
  /** Name and grid size of the current page. */
  onPageSettings: () => void;
  /** Open the auto-switch (context) rules. */
  onRules: () => void;
  onClose: () => void;
}) {
  const { draft } = props;
  const profile = draft.profiles.find((p) => p.id === draft.activeProfileId)!;
  const apply = (next: Config | null) => next && props.onDraft(next);

  return (
    <Sheet title="Pages and profiles" onClose={props.onClose}>
      <section className="flex flex-col gap-2">
        <h3 className="text-sm font-semibold tracking-wide text-slate-400 uppercase">Profile</h3>
        <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Profile">
          {draft.profiles.map((p) => (
            <button
              key={p.id}
              role="radio"
              aria-checked={p.id === profile.id}
              onClick={() => apply(setActiveProfile(draft, p.id))}
              className={`rounded-xl px-4 py-2 ${
                p.id === profile.id ? 'bg-sky-600 font-medium' : 'bg-slate-800'
              }`}
            >
              {p.name}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-2">
          <ProfileName
            key={profile.id}
            name={profile.name}
            onRename={(n) => apply(renameProfile(draft, profile.id, n))}
          />
          <button
            aria-label="New profile"
            className={iconBtn}
            onClick={() => {
              const r = addProfile(draft);
              if (r) apply(setActiveProfile(r.config, r.profileId));
            }}
          >
            <Plus className="h-5 w-5" />
          </button>
          <button
            aria-label="Duplicate profile"
            className={iconBtn}
            onClick={() => {
              const r = duplicateProfile(draft, profile.id);
              if (r) apply(setActiveProfile(r.config, r.profileId));
            }}
          >
            <Copy className="h-5 w-5" />
          </button>
          <button
            aria-label="Delete profile"
            className={`${iconBtn} text-rose-300`}
            disabled={draft.profiles.length <= 1}
            onClick={() => apply(deleteProfile(draft, profile.id))}
          >
            <Trash2 className="h-5 w-5" />
          </button>
        </div>
      </section>

      <section className="mt-5 flex flex-col gap-2">
        <h3 className="text-sm font-semibold tracking-wide text-slate-400 uppercase">
          Pages in {profile.name}
        </h3>
        <ul className="flex flex-col gap-2">
          {profile.pages.map((g, i) => {
            const current = g.id === props.currentPageId;
            return (
              <li key={g.id} className="flex items-center gap-2">
                <button
                  aria-current={current || undefined}
                  onClick={() => {
                    props.onShowPage(profile.id, g.id);
                    props.onClose();
                  }}
                  className={`min-h-11 flex-1 truncate rounded-xl px-3 text-left ${
                    current ? 'bg-sky-900/60 ring-2 ring-sky-400' : 'bg-slate-800'
                  }`}
                >
                  <span className="mr-2 text-slate-500 tabular-nums">{i + 1}</span>
                  {g.name}
                </button>
                <button
                  aria-label={`Move ${g.name} up`}
                  className={iconBtn}
                  disabled={i === 0}
                  onClick={() => apply(movePage(draft, g.id, -1))}
                >
                  <ArrowUp className="h-5 w-5" />
                </button>
                <button
                  aria-label={`Move ${g.name} down`}
                  className={iconBtn}
                  disabled={i === profile.pages.length - 1}
                  onClick={() => apply(movePage(draft, g.id, 1))}
                >
                  <ArrowDown className="h-5 w-5" />
                </button>
                <button
                  aria-label={`Duplicate ${g.name}`}
                  className={iconBtn}
                  onClick={() => {
                    const r = duplicatePage(draft, g.id);
                    if (r) apply(r.config);
                  }}
                >
                  <Copy className="h-5 w-5" />
                </button>
                <button
                  aria-label={`Delete ${g.name}`}
                  className={`${iconBtn} text-rose-300`}
                  disabled={profile.pages.length <= 1}
                  onClick={() => apply(deletePage(draft, g.id))}
                >
                  <Trash2 className="h-5 w-5" />
                </button>
              </li>
            );
          })}
        </ul>
        <div className="mt-1 flex gap-2">
          <button
            className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-slate-800 py-3"
            onClick={() => {
              const r = addPage(draft, profile.id);
              if (!r) return;
              apply(r.config);
              props.onShowPage(profile.id, r.pageId);
            }}
          >
            <Plus className="h-5 w-5" /> Add page
          </button>
          <button
            className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-slate-800 py-3"
            onClick={props.onPageSettings}
          >
            <Ruler className="h-5 w-5" /> This page: name &amp; size
          </button>
        </div>
      </section>

      <section className="mt-5 flex flex-col gap-2">
        <h3 className="text-sm font-semibold tracking-wide text-slate-400 uppercase">
          Auto-switch
        </h3>
        <button
          className="flex items-center justify-center gap-2 rounded-xl bg-slate-800 py-3"
          onClick={props.onRules}
        >
          <Wand2 className="h-5 w-5" /> Rules: show a page for the focused app (
          {draft.contextRules.length})
        </button>
      </section>
    </Sheet>
  );
}
