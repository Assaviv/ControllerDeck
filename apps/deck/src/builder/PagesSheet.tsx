import { useState } from 'react';
import { ArrowDown, ArrowUp, Copy, Plus, Ruler, Star, Trash2, Wand2 } from 'lucide-react';
import type { Config } from '@controllerdeck/protocol';
import { Sheet } from './Sheet';
import { inputCls } from './form/ui';
import { rulesOf } from '../state/rules';
import {
  addPage,
  addProfile,
  brokenPageLinks,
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
 * Edit mode: the shown profile's pages (open, reorder, duplicate, delete, add) and the
 * profiles (show, rename, add, duplicate, delete, make default). Picking a profile only
 * changes what this phone shows (local); the other changes go to the draft and Save in
 * the edit bar writes them.
 */
export function PagesSheet(props: {
  draft: Config;
  onDraft: (next: Config) => void;
  /** The profile this phone shows (and edits). */
  profileId: string;
  currentPageId: string;
  /** Show this page in the editor. */
  onShowPage: (profileId: string, pageId: string) => void;
  /** Show this profile (on this phone only). */
  onShowProfile: (profileId: string) => void;
  /** Name and grid size of the current page. */
  onPageSettings: () => void;
  /** Open the auto-switch (context) rules. */
  onRules: () => void;
  onClose: () => void;
}) {
  const { draft } = props;
  const profile = draft.profiles.find((p) => p.id === props.profileId) ?? draft.profiles[0]!;
  const [notice, setNotice] = useState<string | null>(null);
  const apply = (next: Config | null) => {
    if (!next) return;
    setNotice(null);
    props.onDraft(next);
  };
  /** Deletes, then says how many "Go to page" buttons now point nowhere (Save waits for them). */
  const applyDelete = (next: Config | null, what: string) => {
    if (!next) return;
    const before = brokenPageLinks(draft).size;
    const broken = brokenPageLinks(next).size - before;
    props.onDraft(next);
    setNotice(
      broken > 0
        ? `${broken} “Go to page” button${broken > 1 ? 's' : ''} opened this ${what}. Point ${broken > 1 ? 'them' : 'it'} elsewhere before saving.`
        : null,
    );
  };

  return (
    <Sheet
      title="Pages and profiles"
      onClose={props.onClose}
      footer={
        <div className="flex items-center gap-3">
          <p className="min-w-0 flex-1 text-sm text-slate-400">
            Page and profile changes are saved with{' '}
            <span className="font-medium text-slate-200">Save</span> in the edit bar.
          </p>
          <button
            className="shrink-0 rounded-xl bg-sky-600 px-6 py-3 font-medium"
            onClick={props.onClose}
          >
            Done
          </button>
        </div>
      }
    >
      <section className="flex flex-col gap-2">
        <h3 className="text-sm font-semibold tracking-wide text-slate-400 uppercase">Profile</h3>
        <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Profile">
          {draft.profiles.map((p) => (
            <button
              key={p.id}
              role="radio"
              aria-checked={p.id === profile.id}
              onClick={() => props.onShowProfile(p.id)}
              className={`rounded-xl px-4 py-2 ${
                p.id === profile.id ? 'bg-sky-600 font-medium' : 'bg-slate-800'
              }`}
            >
              {p.name}
              {p.id === draft.activeProfileId && (
                <Star aria-label="default" className="ml-1.5 inline h-3.5 w-3.5 align-[-2px]" />
              )}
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
              if (!r) return;
              apply(r.config);
              props.onShowProfile(r.profileId);
            }}
          >
            <Plus className="h-5 w-5" />
          </button>
          <button
            aria-label="Duplicate profile"
            className={iconBtn}
            onClick={() => {
              const r = duplicateProfile(draft, profile.id);
              if (!r) return;
              apply(r.config);
              props.onShowProfile(r.profileId);
            }}
          >
            <Copy className="h-5 w-5" />
          </button>
          <button
            aria-label="Delete profile"
            className={`${iconBtn} text-rose-300`}
            disabled={draft.profiles.length <= 1}
            onClick={() => applyDelete(deleteProfile(draft, profile.id), 'profile')}
          >
            <Trash2 className="h-5 w-5" />
          </button>
        </div>
        {/* Which profile a phone shows is its own choice; the default is for phones that
            haven't picked one yet. */}
        {profile.id === draft.activeProfileId ? (
          <p className="text-sm text-slate-400">
            <Star className="mr-1 inline h-4 w-4 align-[-3px]" />
            Default profile for phones that haven’t picked one
          </p>
        ) : (
          <button
            className="self-start text-sm text-sky-300 underline"
            onClick={() => apply(setActiveProfile(draft, profile.id))}
          >
            Make {profile.name} the default for new phones
          </button>
        )}
      </section>

      {notice && (
        <p role="alert" className="mt-3 text-sm text-amber-300">
          {notice}
        </p>
      )}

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
                  onClick={() => applyDelete(deletePage(draft, g.id), 'page')}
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
          {rulesOf(draft, props.profileId).length})
        </button>
      </section>
    </Sheet>
  );
}
