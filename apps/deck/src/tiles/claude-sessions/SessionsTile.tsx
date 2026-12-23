import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { ClaudeSession, ClaudeValue, Tile } from '@controllerdeck/protocol';
import { claudeListStore } from '../../state/claudeList';
import { isEditing } from '../../state/config';
import { useStateKey } from '../../state/status';
import { ClaudeSessionRow, openSession } from '../../ui/ClaudeSessionRow';
import { sessionCounts, sessionTabs } from '../../ui/claudeText';
import { tileSurface } from '../../ui/colors';
import type { TilePreviewProps, TileRenderProps } from '../define';
import { SAMPLE_NOW } from '../status/claudeSample';
import { NO_DATA } from '../status/parts';

// Every Claude Code session on one tile (09/06). The size it really has decides what it shows:
// as many whole rows as fit, or only how many wait and work when that is less than two.

/** Room around the rows, the header above them, and a row with the gap below it (px). */
const PAD = 8;
const HEADER = 24;
const ROW = 44;
const GAP = 4;
/** Below this a row has no room for a title. */
const MIN_ROW_WIDTH = 160;
/** A press that moved further than this is not a tap. */
const SLOP = 10;

/** Before the first measurement, and in tests, where layout is 0×0. */
const FALLBACK = { w: 320, h: 240 };

function useSize() {
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState(FALLBACK);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => {
      const { clientWidth: w, clientHeight: h } = el;
      if (w > 0 && h > 0) setSize((s) => (s.w === w && s.h === h ? s : { w, h }));
    };
    update();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return { ref, size };
}

const rowsIn = (h: number) => Math.floor((h - 2 * PAD - HEADER + GAP) / (ROW + GAP));

/** `now`: a preview, with its own time, where nothing can be tapped. */
function SessionsFace(props: { tile: Tile; value: ClaudeValue | undefined; now?: number }) {
  const { value, now } = props;
  const { ref, size } = useSize();
  const live = now === undefined;
  const sessions = sessionTabs(value?.sessions ?? []);
  const fit = rowsIn(size.h);
  const narrow = size.w < MIN_ROW_WIDTH;

  const tap = (open: () => void) => (live ? () => !isEditing() && open() : undefined);
  const openAll = () =>
    sessions.length === 1 ? openSession(sessions[0]!.session) : claudeListStore.getState().open();

  let body: ReactNode;
  if (!sessions.length) {
    body = (
      <p className="m-auto text-center text-sm font-semibold opacity-80">
        {value ? 'No Claude session' : NO_DATA}
      </p>
    );
  } else if (fit < 2 || narrow) {
    const counts = sessionCounts(value!.sessions);
    body = (
      <Tappable
        onTap={tap(openAll)}
        className={`flex-1 justify-center text-sm font-semibold ${narrow ? 'flex-col' : 'flex-wrap content-center gap-x-1.5'}`}
      >
        {counts.map((text, i) => (
          <span key={text} className="whitespace-nowrap">
            {text}
            {!narrow && i < counts.length - 1 && ' ·'}
          </span>
        ))}
      </Tappable>
    );
  } else {
    // The line about the rest takes a row's place.
    const shown = sessions.length > fit ? sessions.slice(0, fit - 1) : sessions;
    const rest = sessions.slice(shown.length);
    const waiting = rest.filter(({ session }) => session.state === 'needs-input').length;
    body = (
      <>
        {shown.map(({ session, name }) => (
          <ClaudeSessionRow
            key={session.sessionId}
            session={session}
            name={name}
            now={now}
            onOpen={tap(() => openSession(session))}
            className="max-h-14 flex-1 rounded-xl bg-black/20 px-2.5"
          />
        ))}
        {rest.length > 0 && (
          <Tappable
            onTap={tap(claudeListStore.getState().open)}
            className="min-h-11 shrink-0 justify-center rounded-xl text-sm font-semibold"
          >
            {`+${rest.length} more`}
            {waiting > 0 && ` · ${waitingText(waiting)}`}
          </Tappable>
        )}
      </>
    );
  }

  return (
    <div
      ref={ref}
      data-nodata={value === undefined || undefined}
      className="@container flex h-full w-full min-w-0 flex-col overflow-hidden"
      style={{ padding: PAD, gap: GAP }}
    >
      <div
        className="flex shrink-0 items-center justify-between gap-2 px-1.5 text-xs font-semibold"
        // The gap below it is part of its height.
        style={{ height: HEADER - GAP }}
      >
        <span className="min-w-0 truncate opacity-80">{captionOf(props.tile)}</span>
        {sessions.length > 0 && <span className="shrink-0 tabular-nums">{sessions.length}</span>}
      </div>
      {body}
    </div>
  );
}

const captionOf = (tile: Tile) => tile.label || 'Claude sessions';
const waitingText = (n: number) => (n === 1 ? '1 needs input' : `${n} need input`);

function Tappable(props: { onTap?: () => void; className: string; children: ReactNode }) {
  const cls = `flex w-full min-w-0 items-center ${props.className}`;
  if (!props.onTap) return <div className={cls}>{props.children}</div>;
  return (
    <button type="button" onClick={props.onTap} className={`active:brightness-125 ${cls}`}>
      {props.children}
    </button>
  );
}

const MIN = 60_000;
const sample = (title: string, state: ClaudeSession['state'], min: number): ClaudeSession => ({
  sessionId: title,
  state,
  title,
  project: '',
  message: '',
  at: SAMPLE_NOW,
  since: SAMPLE_NOW - min * MIN,
  startedAt: min,
});
/** Made up, never the user's own. */
const SAMPLE: ClaudeValue = {
  sessions: [
    sample('Phone controller', 'needs-input', 2),
    sample('Fix login bug', 'working', 5),
    sample('Collections API', 'done', 12),
  ],
};

/** Static face for the editor, the inspector and the drag ghost. */
export function SessionsPreview({ tile }: TilePreviewProps) {
  return <SessionsFace tile={tile} value={SAMPLE} now={SAMPLE_NOW} />;
}

/** The live tile. A swipe or a long press may start on a row: only a tap in place opens it. */
export function SessionsTile({ tile, host }: TileRenderProps) {
  // Destructured: the React compiler lint treats an object whose member feeds `ref` as a ref.
  const { attach, attributes, listeners, style, lifted } = host;
  const value = useStateKey('claude') as ClaudeValue | undefined;
  const surface = tileSurface(tile);
  const press = useRef({ x: 0, y: 0, moved: false });

  return (
    <div
      ref={attach}
      {...attributes}
      {...listeners}
      // Not a button: the rows in it are.
      role="group"
      aria-label={captionOf(tile)}
      aria-disabled={undefined}
      style={{ ...style, ...surface.style }}
      data-color={surface.base}
      data-tile={tile.id}
      onPointerDown={(e) => {
        press.current = { x: e.clientX, y: e.clientY, moved: false };
      }}
      onPointerMove={(e) => {
        const p = press.current;
        if (Math.hypot(e.clientX - p.x, e.clientY - p.y) > SLOP) p.moved = true;
      }}
      onClickCapture={(e) => {
        // `detail` is 0 for a click made with the keyboard or a screen reader.
        if (e.detail > 0 && press.current.moved) e.stopPropagation();
      }}
      className={`flex min-h-0 min-w-0 overflow-hidden rounded-3xl ${surface.text} ${lifted ? 'opacity-30' : ''}`}
    >
      <SessionsFace tile={tile} value={value} />
    </div>
  );
}
