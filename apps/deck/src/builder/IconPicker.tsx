import { useState } from 'react';
import { Search } from 'lucide-react';
import { ICON_NAMES, TileIcon } from '../ui/icons';
import { inputCls } from './form/ui';

// prettier-ignore
const EMOJI = [
  '🚀', '⭐', '🔥', '⚡', '💡', '🎯', '✅', '❌', '⚠️', '❤️', '😀', '😎', '🤖', '👾', '🎮', '🎵',
  '🎧', '🔊', '🔇', '🎤', '📷', '🎬', '📺', '💻', '🖥️', '⌨️', '🖱️', '📱', '🔒', '🔓', '🔑', '🛡️',
  '📁', '📂', '📝', '📋', '📌', '📎', '✂️', '🗑️', '💾', '📦', '🔍', '🌐', '✉️', '💬', '📞', '🔔',
  '⏰', '⏱️', '📅', '☀️', '🌙', '☕', '🍕', '🏠', '🚗', '✈️', '💰', '🛒', '🎁', '🏆', '🧪', '🐛',
  '🔧', '🔨', '⚙️', '🧠', '👍', '👎', '👋', '🙏', '🎉', '🌈', '🐱', '🐶',
];

/** Search lucide icons by name, or choose an emoji (or type any emoji from the keyboard). */
export function IconPicker(props: {
  value: string | undefined;
  onChange: (icon: string | undefined) => void;
}) {
  const [tab, setTab] = useState<'icons' | 'emoji'>('icons');
  const [query, setQuery] = useState('');
  const q = query.trim().toLowerCase().replace(/\s+/g, '-');
  const names = q ? ICON_NAMES.filter((n) => n.includes(q)) : ICON_NAMES;

  const cell = (on: boolean) =>
    `flex aspect-square items-center justify-center rounded-xl ${
      on ? 'bg-sky-600 ring-2 ring-white' : 'bg-slate-800 hover:bg-slate-700'
    }`;

  return (
    <div className="flex flex-col gap-3">
      <div className="grid grid-cols-3 gap-2" role="tablist">
        {(['icons', 'emoji'] as const).map((t) => (
          <button
            key={t}
            type="button"
            role="tab"
            aria-selected={tab === t}
            onClick={() => setTab(t)}
            className={`min-h-11 rounded-xl ${tab === t ? 'bg-sky-600' : 'bg-slate-800'}`}
          >
            {t === 'icons' ? 'Icons' : 'Emoji'}
          </button>
        ))}
        <button
          type="button"
          className="min-h-11 rounded-xl bg-slate-800"
          onClick={() => props.onChange(undefined)}
        >
          No icon
        </button>
      </div>
      {tab === 'icons' ? (
        <>
          <div className="relative">
            <Search className="pointer-events-none absolute top-3.5 left-3 h-5 w-5 text-slate-500" />
            <input
              className={`${inputCls} pl-10`}
              placeholder="Search icons (e.g. play, terminal)"
              aria-label="Search icons"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          <div className="grid max-h-64 grid-cols-6 gap-2 overflow-y-auto p-1 sm:grid-cols-8">
            {names.map((n) => (
              <button
                key={n}
                type="button"
                title={n}
                aria-label={`Icon ${n}`}
                aria-pressed={props.value === n}
                onClick={() => props.onChange(n)}
                className={cell(props.value === n)}
              >
                <TileIcon name={n} className="h-6 w-6" />
              </button>
            ))}
          </div>
          {names.length === 0 && (
            <p className="text-sm text-slate-400">
              No icon called “{query}”. Try an emoji instead.
            </p>
          )}
        </>
      ) : (
        <>
          <div className="grid max-h-64 grid-cols-6 gap-2 overflow-y-auto p-1 sm:grid-cols-8">
            {EMOJI.map((e) => (
              <button
                key={e}
                type="button"
                aria-label={`Emoji ${e}`}
                aria-pressed={props.value === e}
                onClick={() => props.onChange(e)}
                className={`${cell(props.value === e)} text-2xl`}
              >
                {e}
              </button>
            ))}
          </div>
          <label className="flex flex-col gap-1 text-sm text-slate-400">
            Or type any emoji:
            <input
              className={inputCls}
              maxLength={16}
              aria-label="Type an emoji"
              placeholder="🙂"
              onChange={(e) => {
                const v = e.target.value.trim();
                // Plain words would be read as icon names; only symbols/emoji here.
                if (v && !/^[\w-]+$/.test(v)) props.onChange(v);
              }}
            />
          </label>
        </>
      )}
    </div>
  );
}
