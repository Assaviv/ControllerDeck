import type { ClaudeValue } from '@controllerdeck/protocol';
import { Sheet } from '../builder/Sheet';
import { useClaudeList } from '../state/claudeList';
import { useStateKey } from '../state/status';
import { ClaudeSessionRow, openSession } from './ClaudeSessionRow';
import { sessionTabs } from './claudeText';

/** Every Claude session, when the tile has no room for all of them (09/06). */
export function ClaudeListSheet() {
  const isOpen = useClaudeList((s) => s.isOpen);
  const close = useClaudeList((s) => s.close);
  const value = useStateKey(isOpen ? 'claude' : null) as ClaudeValue | undefined;
  if (!isOpen) return null;
  return (
    <Sheet title="Claude sessions" onClose={close}>
      <div data-testid="claude-list" className="@container flex flex-col gap-2">
        {value?.sessions.length ? (
          sessionTabs(value.sessions).map(({ session, name }) => (
            <ClaudeSessionRow
              key={session.sessionId}
              session={session}
              name={name}
              className="rounded-xl bg-slate-800 px-3 py-1.5"
              onOpen={() => {
                close();
                openSession(session);
              }}
            />
          ))
        ) : (
          <p className="text-slate-300">{value ? 'No Claude session.' : 'Waiting for the PC…'}</p>
        )}
      </div>
    </Sheet>
  );
}
