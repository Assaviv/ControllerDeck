import {
  STATUS_SOURCES,
  USAGE_LIMITS,
  StatusProps,
  isClaudeSessionSource,
  type ClaudeValue,
  type StatusFormat,
  type StatusSource,
  type TileAction,
  type UsageLimit,
} from '@controllerdeck/protocol';
import { FieldShell, inputCls } from '../../builder/form/ui';
import type { TileEditorProps } from '../define';
import { useStateKey } from '../../state/status';
import { FORMATS_FOR } from './StatusTile';

export const SOURCE_NAMES: Record<StatusSource, string> = {
  clock: 'Clock',
  'sys.cpu': 'CPU',
  'sys.mem': 'Memory',
  'media.nowPlaying': 'Now playing',
  volume: 'Volume',
  git: 'Git repo',
  'window.active': 'Focused app',
  claude: 'Claude Code',
  'claude.context': 'Claude context',
  'claude.usage': 'Claude usage',
  'claude.agents': 'Claude agents',
  'claude.activity': 'Claude activity',
  'claude.tokens': 'Claude tokens',
};

/**
 * The tap action a Claude tile starts with when it has none: bring the terminal (Ptyxis,
 * Fedora's default) to the front. An ordinary action, so the user can change or remove it.
 */
export const FOCUS_TERMINAL: TileAction = {
  connector: 'window.focus-app',
  params: { app: 'org.gnome.Ptyxis' },
};

const FORMAT_NAMES: Record<StatusFormat, string> = {
  text: 'Text',
  'big-number': 'Big number',
  bar: 'Bar',
};

/**
 * Props after picking `source`: the format is kept when the new source supports it, and
 * `repo` exists only on git tiles (kept from before, or empty for the user to fill in).
 * `project` is kept between the sources about one Claude session.
 */
export function withSource(
  prev: Record<string, unknown>,
  source: StatusSource,
): Record<string, unknown> {
  const format = FORMATS_FOR[source].find((f) => f === prev.format) ?? 'text';
  if (isClaudeSessionSource(source) && typeof prev.project === 'string')
    return { source, format, project: prev.project };
  if (source !== 'git') return { source, format };
  return { source, format, repo: typeof prev.repo === 'string' ? prev.repo : '' };
}

/** The first problem with the repo folder, worded by the shared schema. */
function repoError(props: Record<string, unknown>): string | undefined {
  if (!props.repo) return undefined; // empty: the "required" tag says it
  const r = StatusProps.safeParse(props);
  return r.error?.issues.find((i) => i.path[0] === 'repo')?.message;
}

/** A row of toggle buttons for one enum prop (the slider editor uses it too). */
export function Choices<T extends string>(props: {
  legend: string;
  options: readonly T[];
  names: Record<T, string>;
  value: T;
  onPick: (v: T) => void;
}) {
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-2 font-medium">{props.legend}</legend>
      <div className="flex flex-wrap gap-2">
        {props.options.map((o) => (
          <button
            key={o}
            type="button"
            aria-pressed={props.value === o}
            onClick={() => props.onPick(o)}
            className={`min-h-11 rounded-xl px-3 ${
              props.value === o ? 'bg-sky-900/60 ring-2 ring-sky-400' : 'bg-slate-800'
            }`}
          >
            <bdi>{props.names[o]}</bdi>
          </button>
        ))}
      </div>
    </fieldset>
  );
}

const LIMIT_NAMES: Record<UsageLimit, string> = {
  '5h': '5 hours',
  week: 'Week',
  tightest: 'The tightest',
};

/** Which session: the newest, or one of the projects Claude runs in now. */
function SessionChoice(props: {
  project: string | undefined;
  onPick: (project: string | undefined) => void;
}) {
  const value = useStateKey('claude') as ClaudeValue | undefined;
  // The chosen one stays in the list while it isn't running.
  const projects = [props.project, ...(value?.sessions ?? []).map((s) => s.project)].filter(
    (p) => !!p,
  ) as string[];
  const options = ['', ...[...new Set(projects)].sort((a, b) => a.localeCompare(b))];
  return (
    <Choices
      legend="Session"
      options={options}
      names={{ ...Object.fromEntries(options.map((p) => [p, p])), '': 'Newest' }}
      value={props.project ?? ''}
      onPick={(p) => props.onPick(p || undefined)}
    />
  );
}

/** A tile that had only the prefilled "focus the terminal" gets its tap back for the details. */
const isPrefilled = (a: TileAction | undefined) =>
  a?.connector === FOCUS_TERMINAL.connector && a.params.app === FOCUS_TERMINAL.params.app;

/** The new Claude tiles: without an action, a tap opens the detail sheet. */
const opensDetails = (s: StatusSource) => isClaudeSessionSource(s) || s === 'claude.usage';

/** Inspector fields: what to show (source), how (format) and, for git, which folder. */
export function StatusEditor({ tile, onChange }: TileEditorProps) {
  const raw = tile.props;
  const source = STATUS_SOURCES.find((s) => s === raw.source) ?? 'clock';
  const formats = FORMATS_FOR[source];
  const format = formats.find((f) => f === raw.format) ?? 'text';
  const set = (props: Record<string, unknown>) => onChange({ props });
  const repo = typeof raw.repo === 'string' ? raw.repo : '';
  const error = repoError(raw);

  return (
    <div className="flex flex-col gap-4">
      <Choices
        legend="Shows"
        options={STATUS_SOURCES}
        names={SOURCE_NAMES}
        value={source}
        onPick={(s) =>
          onChange({
            props: withSource(raw, s),
            ...(s === 'claude' && !tile.action ? { action: FOCUS_TERMINAL } : {}),
            ...(opensDetails(s) && isPrefilled(tile.action) ? { action: undefined } : {}),
          })
        }
      />
      {formats.length > 1 && (
        <Choices
          legend="Look"
          options={formats}
          names={FORMAT_NAMES}
          value={format}
          onPick={(f) => set({ ...raw, format: f })}
        />
      )}
      {isClaudeSessionSource(source) && (
        <SessionChoice
          project={typeof raw.project === 'string' ? raw.project : undefined}
          onPick={(project) => set({ source, format, ...(project ? { project } : {}) })}
        />
      )}
      {source === 'claude.usage' && (
        <Choices
          legend="Limit"
          options={USAGE_LIMITS}
          names={LIMIT_NAMES}
          value={USAGE_LIMITS.find((l) => l === raw.limit) ?? 'week'}
          onPick={(limit) => set({ source, format, limit })}
        />
      )}
      {opensDetails(source) && (
        <p className="text-sm text-slate-400">
          {tile.action
            ? 'A tap runs the action above. Remove it to open the details of the session instead.'
            : 'A tap opens the details of the session.'}
        </p>
      )}
      {source === 'git' && (
        <FieldShell
          id="status-repo"
          label="Repo folder"
          required
          hint="The folder on the PC, e.g. /home/you/project"
          error={error}
        >
          <input
            id="status-repo"
            className={inputCls}
            value={repo}
            placeholder="/home/you/project"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            aria-invalid={!!error}
            aria-describedby={error ? 'status-repo-error' : undefined}
            onChange={(e) => set({ ...raw, repo: e.target.value })}
          />
        </FieldShell>
      )}
    </div>
  );
}
