import { useState } from 'react';
import { Minus, Plus } from 'lucide-react';
import { GRID_LIMITS, type Page } from '@controllerdeck/protocol';
import { resizeGrid } from './layout';
import { Sheet } from './Sheet';

function Stepper(props: {
  label: string;
  value: number;
  min: number;
  max: number;
  onChange: (v: number) => void;
}) {
  return (
    <div className="flex items-center justify-between py-2">
      <span>{props.label}</span>
      <div className="flex items-center gap-3">
        <button
          aria-label={`Fewer ${props.label.toLowerCase()}`}
          className="rounded-lg bg-slate-800 p-2 disabled:opacity-40"
          disabled={props.value <= props.min}
          onClick={() => props.onChange(props.value - 1)}
        >
          <Minus className="h-5 w-5" />
        </button>
        <span className="w-6 text-center tabular-nums">{props.value}</span>
        <button
          aria-label={`More ${props.label.toLowerCase()}`}
          className="rounded-lg bg-slate-800 p-2 disabled:opacity-40"
          disabled={props.value >= props.max}
          onClick={() => props.onChange(props.value + 1)}
        >
          <Plus className="h-5 w-5" />
        </button>
      </div>
    </div>
  );
}

/** Page name and size (only the size for a folder, whose name is its tile's label). Shrinking is refused while tiles would be cut off; those are listed. */
export function PageSettingsSheet(props: {
  page: Page;
  folder?: boolean;
  onApply: (page: Page) => void;
  onClose: () => void;
}) {
  const { page } = props;
  const [name, setName] = useState(page.name);
  const [cols, setCols] = useState(page.grid.cols);
  const [rows, setRows] = useState(page.grid.rows);

  const change = resizeGrid(page, cols, rows);
  const blocked = !change.ok && change.reason === 'blocked' ? change.tiles : [];
  const nameOk = name.trim().length > 0 && name.trim().length <= 64;

  const apply = () => {
    if (!change.ok || !nameOk) return;
    props.onApply({ ...change.page, name: name.trim() });
  };

  return (
    <Sheet
      title={props.folder ? 'Folder size' : 'Page settings'}
      onClose={props.onClose}
      footer={
        <div className="flex gap-2">
          <button className="flex-1 rounded-xl bg-slate-800 py-3" onClick={props.onClose}>
            Cancel
          </button>
          <button
            className="flex-1 rounded-xl bg-sky-600 py-3 font-medium disabled:opacity-40"
            disabled={!change.ok || !nameOk}
            onClick={apply}
          >
            Apply
          </button>
        </div>
      }
    >
      {!props.folder && (
        <label className="flex flex-col gap-1 py-2">
          <span className="text-sm text-slate-400">Name</span>
          <input
            className="rounded-lg bg-slate-800 px-3 py-2"
            value={name}
            maxLength={64}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
      )}
      <Stepper
        label="Columns"
        value={cols}
        min={GRID_LIMITS.minCols}
        max={GRID_LIMITS.maxCols}
        onChange={setCols}
      />
      <Stepper
        label="Rows"
        value={rows}
        min={GRID_LIMITS.minRows}
        max={GRID_LIMITS.maxRows}
        onChange={setRows}
      />
      {blocked.length > 0 && (
        <div
          role="alert"
          className="mt-2 rounded-xl bg-rose-500/15 px-4 py-3 text-sm text-rose-200"
        >
          <p className="mb-1">Move or delete these tiles first, they would be cut off:</p>
          <ul className="list-disc pl-5">
            {blocked.map((t) => (
              <li key={t.id}>
                {t.label || t.type} (column {t.pos.x + 1}, row {t.pos.y + 1})
              </li>
            ))}
          </ul>
        </div>
      )}
    </Sheet>
  );
}
