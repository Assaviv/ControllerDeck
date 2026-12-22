import type { ClaudeSession } from '@controllerdeck/protocol';
import { claudePopupStore } from '../state/claudePopup';
import { usePcText } from '../state/status';
import { duration, otherProject, sessionLook, spokenDuration } from './claudeText';

/** Opens the detail sheet for `s`. While it asks something, the sheet closes once that is answered. */
export function openSession(s: ClaudeSession): void {
  const asks = s.state === 'needs-input' && !!(s.detail || s.message);
  claudePopupStore.getState().open(s.sessionId, asks);
}

/**
 * One session of a list (09/06): its state, name and the time in that state. Without `onOpen`
 * it can't be tapped (a preview, with its own time `now`).
 */
export function ClaudeSessionRow(props: {
  session: ClaudeSession;
  name: string;
  onOpen?: () => void;
  now?: number;
  className: string;
}) {
  const { session: s, name, onOpen } = props;
  const look = sessionLook(s);
  const time = usePcText((now) => duration(now - look.since), props.now);
  const project = otherProject(s);
  const row = `flex min-h-11 w-full min-w-0 items-center gap-2.5 text-left ${props.className} ${s.quiet ? 'opacity-60' : ''}`;
  const inside = (
    <>
      <span
        data-testid="claude-state"
        data-state={s.quiet ? 'quiet' : s.state}
        className={`h-2.5 w-2.5 shrink-0 rounded-full ${look.dot}`}
      />
      <span className="min-w-0 flex-1">
        {/* `dir`: a Hebrew title is cut at its own end. It stays next to the dot. */}
        <span dir="auto" className="block truncate text-left text-sm leading-tight font-semibold">
          {name}
        </span>
        <span className="flex items-baseline justify-between gap-2 text-xs leading-tight">
          <span className="min-w-0 truncate opacity-80">
            {look.text}
            {project && (
              <span className="hidden @[17rem]:inline">
                {' · '}
                <bdi>{project}</bdi>
              </span>
            )}
          </span>
          <span className="shrink-0 tabular-nums opacity-80">{time}</span>
        </span>
      </span>
    </>
  );
  if (!onOpen) return <div className={row}>{inside}</div>;
  return (
    <button
      type="button"
      data-session={s.sessionId}
      aria-label={`${name}, ${look.text.toLowerCase()}, ${spokenDuration(time)}`}
      onClick={onOpen}
      className={`active:brightness-125 ${row}`}
    >
      {inside}
    </button>
  );
}
