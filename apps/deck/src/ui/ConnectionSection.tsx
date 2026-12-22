import { useState } from 'react';
import { Bluetooth } from 'lucide-react';
import { loadSetup } from '../device/bluetoothSetup';
import type { ConnectionMode } from '../device/settings';
import { useConnection } from '../net/connection';
import { bluetoothGranted, bluetoothSupported } from '../net/serialTransport';
import { socket, type ConnState } from '../net/socket';

const MODES: { mode: ConnectionMode; name: string; hint: string }[] = [
  {
    mode: 'auto',
    name: 'Automatic',
    hint: 'The cable when it is plugged in, otherwise Bluetooth.',
  },
  { mode: 'usb', name: 'Cable', hint: 'Only the cable. Bluetooth is not used.' },
  { mode: 'bluetooth', name: 'Bluetooth', hint: 'Only Bluetooth, even with the cable plugged in.' },
];

const buttonCls = 'rounded-xl bg-slate-800 px-4 py-2';

/** Settings → Connection on the phone (06/04): which connection to use, and the chosen PC. */
export function ConnectionSection(props: {
  conn: ConnState;
  mode: ConnectionMode;
  onMode: (mode: ConnectionMode) => void;
  /** "Allow Bluetooth connections" on the PC, as last seen; undefined = not known. */
  allowed?: boolean;
  /** Opens the setup guide. */
  onSetup: () => void;
}) {
  const { conn, mode, onSetup } = props;
  const active = useConnection((s) => s.active);
  const granted = useConnection((s) => s.granted);
  const [problem, setProblem] = useState<string | null>(null);

  const pick = async (next: ConnectionMode) => {
    // Without a chosen PC, Bluetooth only would cut this phone off. Set to the cable, nobody
    // has asked Chrome yet whether there is one.
    if (next === 'bluetooth' && !granted && !(await bluetoothGranted())) onSetup();
    else props.onMode(next);
  };
  const choose = () => {
    setProblem(null);
    socket.choose().catch(() => setProblem('Chrome could not open its list. Try again.'));
  };

  const inUse =
    conn !== 'open'
      ? 'Not connected'
      : active === 'bluetooth'
        ? 'Connected by Bluetooth'
        : 'Connected by cable';
  return (
    <section className="mt-3 flex flex-col gap-2" aria-label="Connection">
      <div className="flex items-center justify-between">
        <h3 className="text-sm text-slate-400">Connection</h3>
        <span className="text-sm" data-testid="connection-in-use">
          {inUse}
        </span>
      </div>
      {!bluetoothSupported() ? (
        <p className="text-sm text-slate-500">
          Bluetooth needs Chrome 138 or newer on Android. The cable works in any case.
        </p>
      ) : (
        <>
          <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Connection">
            {MODES.map((m) => (
              <button
                key={m.mode}
                role="radio"
                aria-checked={m.mode === mode}
                onClick={() => void pick(m.mode)}
                className={`rounded-xl px-4 py-2 ${
                  m.mode === mode ? 'bg-sky-600 font-medium' : 'bg-slate-800'
                }`}
              >
                {m.name}
              </button>
            ))}
          </div>
          <p className="text-sm text-slate-500">{MODES.find((m) => m.mode === mode)!.hint}</p>
          {conn !== 'open' && mode !== 'usb' && granted && (
            <p className="text-sm text-amber-300">
              {props.allowed === false
                ? `Bluetooth is turned off in ControllerDeck on the PC. ${
                    mode === 'bluetooth' ? 'Choose Automatic, plug' : 'Plug'
                  } in the cable and turn it on under “Devices, backup and status”.`
                : 'For Bluetooth: check that it is on, on the phone and on the PC, and that the PC is near.'}
            </p>
          )}
          {mode !== 'usb' &&
            (granted ? (
              <div className="flex flex-wrap items-center gap-2">
                <span className="flex w-full items-center gap-2">
                  <Bluetooth className="h-4 w-4" aria-hidden /> PC chosen
                </span>
                <button className={buttonCls} onClick={choose}>
                  Choose again
                </button>
                <button className={buttonCls} onClick={onSetup}>
                  {loadSetup() ? 'Continue setup' : 'Set up again'}
                </button>
              </div>
            ) : (
              <button
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-slate-800 py-3"
                onClick={onSetup}
              >
                <Bluetooth className="h-5 w-5" />
                {loadSetup() ? 'Continue Bluetooth setup' : 'Set up Bluetooth'}
              </button>
            ))}
          {problem && (
            <p role="alert" className="text-sm text-rose-300">
              {problem}
            </p>
          )}
        </>
      )}
    </section>
  );
}
