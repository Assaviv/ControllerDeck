import { useEffect, useState, type ReactNode } from 'react';
import type { BluetoothState, ClientMessage, ServerMessage } from '@controllerdeck/protocol';
import { Sheet } from '../builder/Sheet';
import {
  clearSetup,
  loadSetup,
  saveSetup,
  SETUP_STEPS,
  type SetupStep,
} from '../device/bluetoothSetup';
import { loadSettings, type ConnectionMode } from '../device/settings';
import { connectionStore, useConnection } from '../net/connection';
import { useConfig } from '../state/config';
import { BLUETOOTH_STATE } from './bluetoothState';

/** The socket, or a fake in tests. */
export interface SetupLink {
  send(msg: ClientMessage): boolean;
  onMessage(fn: (m: ServerMessage) => void): () => void;
  setMode(mode: ConnectionMode): void;
  choose(): Promise<boolean>;
}

/** Two attempts to open the connection, which Chrome may take 10 s for, and an answer. */
const TEST_MS = 25_000;
/** The PC needs about a second after switching on to know whether Bluetooth works. */
const HEALTH_MS = 2000;

const TITLES: Record<SetupStep, string> = {
  allow: 'Allow Bluetooth on the PC',
  pair: 'Pair the phone and the PC',
  sound: 'Keep the sound on the phone',
  restart: 'Restart Chrome',
  choose: 'Choose your PC',
  test: 'Test the connection',
};

const primaryCls = 'rounded-xl bg-sky-600 px-4 py-3 font-medium disabled:opacity-40';
const secondaryCls = 'rounded-xl bg-slate-800 px-4 py-3 disabled:opacity-40';

const Steps = (props: { children: ReactNode }) => (
  <ol className="flex list-decimal flex-col gap-2 pl-5">{props.children}</ol>
);
const Note = (props: { children: ReactNode }) => (
  <p className="text-sm text-slate-400">{props.children}</p>
);
const Problem = (props: { children: ReactNode }) => (
  <div role="alert" className="flex flex-col gap-2 rounded-xl bg-rose-950/60 p-3 text-rose-200">
    {props.children}
  </div>
);

/** Step 1: `settings.bluetooth`, and whether the PC's Bluetooth works. */
function AllowStep(props: { link: SetupLink; ready: boolean; onNext: () => void }) {
  const { link, ready } = props;
  const config = useConfig((s) => (s.stale ? null : s.config));
  const saving = useConfig((s) => s.savingRev !== null);
  const quickSave = useConfig((s) => s.quickSave);
  const [state, setState] = useState<BluetoothState | undefined>();
  const [failed, setFailed] = useState(false);
  const on = config?.settings.bluetooth === true;

  useEffect(() => {
    if (!ready || !on) return;
    const off = link.onMessage((m) => {
      if (m.type === 'health') setState(m.bluetooth);
    });
    const timer = setInterval(() => link.send({ type: 'health.get' }), HEALTH_MS);
    return () => {
      clearInterval(timer);
      off();
      setState(undefined);
    };
  }, [link, ready, on]);

  if (!ready || !config) return <p>Plug in the cable to start.</p>;
  const health = on && state ? BLUETOOTH_STATE[state] : null;
  return (
    <>
      <p>This lets your phone connect to ControllerDeck by Bluetooth, next to the cable.</p>
      {!on ? (
        <button
          className={primaryCls}
          disabled={saving}
          onClick={() =>
            setFailed(!quickSave({ ...config, settings: { ...config.settings, bluetooth: true } }))
          }
        >
          Allow Bluetooth connections
        </button>
      ) : (
        <p role="status" className={health && !health.ok ? 'text-amber-300' : 'text-emerald-300'}>
          Bluetooth: {health ? health.text : 'checking the PC…'}
        </p>
      )}
      {failed && <Problem>That could not be saved. Try again.</Problem>}
      {on && (
        <button className={primaryCls} disabled={!health?.ok} onClick={props.onNext}>
          Next
        </button>
      )}
    </>
  );
}

/**
 * Setting up Bluetooth, step by step (06/04). Starts on the cable. The steps in Android's and
 * the PC's own settings can only be explained; the others check themselves.
 */
export function BluetoothSetup(props: { link: SetupLink; ready: boolean; onClose: () => void }) {
  const { link, ready } = props;
  const [saved, setSaved] = useState<SetupStep | 'done'>(() => loadSetup()?.step ?? 'allow');
  const [problem, setProblem] = useState<ReactNode>(null);
  const [testing, setTesting] = useState(false);
  const granted = useConnection((s) => s.granted);
  const onBluetooth = useConnection((s) => s.active === 'bluetooth');
  // Chrome may still know this PC from before, also after pairing again: nothing to choose then.
  const step = saved === 'choose' && granted ? 'test' : saved;

  const go = (next: SetupStep | 'done') => {
    if (next === 'done') clearSetup();
    else saveSetup({ step: next, open: true });
    setProblem(null);
    setTesting(false);
    setSaved(next);
  };
  const close = () => {
    if (step !== 'done') saveSetup({ step, open: false });
    props.onClose();
  };

  /**
   * The test moves the socket to Bluetooth only, with the cable still in. The phone's saved
   * setting isn't touched, so it holds again whatever ends the test, also the app being killed.
   */
  useEffect(() => {
    if (!testing) return;
    const off = link.onMessage((m) => {
      if (m.type === 'hello.ok' && connectionStore.getState().active === 'bluetooth') {
        clearSetup();
        setTesting(false);
        setSaved('done');
      }
    });
    link.setMode('bluetooth');
    const timer = setTimeout(() => {
      setTesting(false);
      setProblem('failed');
    }, TEST_MS);
    return () => {
      clearTimeout(timer);
      off();
      link.setMode(loadSettings().connection);
    };
  }, [testing, link]);

  const test = () => {
    setProblem(null);
    if (ready && onBluetooth) go('done');
    else setTesting(true);
  };

  /** Must run straight from the tap, or Chrome refuses to open its list. */
  const choose = async () => {
    setProblem(null);
    try {
      if (await link.choose()) go('test');
      else
        setProblem(
          <>
            <p>No PC was chosen. If the list was empty (“No compatible devices found”):</p>
            <button className={secondaryCls} onClick={() => go('restart')}>
              Restart Chrome again
            </button>
            <button className={secondaryCls} onClick={() => go('pair')}>
              Still empty: pair again
            </button>
          </>,
        );
    } catch {
      setProblem('Chrome could not open its list. Try again.');
    }
  };

  if (step === 'done')
    return (
      <Sheet title="Set up Bluetooth" onClose={close}>
        <div className="flex flex-col gap-4">
          <p className="text-lg font-medium text-emerald-300">Bluetooth works.</p>
          <p>You can unplug the cable. The deck moves to Bluetooth by itself.</p>
          <Note>
            Plug the cable in to charge, or to update the app. The deck then uses the cable again.
          </Note>
          <button className={primaryCls} onClick={close}>
            Done
          </button>
        </div>
      </Sheet>
    );

  const n = SETUP_STEPS.indexOf(step);
  const back = SETUP_STEPS[step === 'test' ? n - 2 : n - 1];
  return (
    <Sheet
      title="Set up Bluetooth"
      onClose={close}
      footer={
        back && (
          <button className={secondaryCls} disabled={testing} onClick={() => go(back)}>
            Back
          </button>
        )
      }
    >
      <div className="flex flex-col gap-4">
        <div>
          <p className="text-sm text-slate-400">
            Step {n + 1} of {SETUP_STEPS.length}
          </p>
          <h3 className="text-lg font-semibold">{TITLES[step]}</h3>
        </div>
        {step === 'allow' && <AllowStep link={link} ready={ready} onNext={() => go('pair')} />}
        {step === 'pair' && (
          <>
            <Steps>
              <li>
                Were they paired before? Remove that first. On the phone: Settings → Connections (or
                Connected devices) → Bluetooth, the gear next to the PC’s name → Unpair. On the PC:
                Settings → Bluetooth, choose the phone and remove it.
              </li>
              <li>On the PC, open Settings → Bluetooth and leave it open.</li>
              <li>
                On the phone, open the Bluetooth settings and tap the PC’s name. Start only from the
                phone, not from the PC.
              </li>
              <li>Check that both show the same number, and confirm on both.</li>
              <li>
                Wait 10 seconds. The PC must still be under “Paired devices” on the phone. If it is
                gone, remove the phone on the PC too and start over.
              </li>
            </Steps>
            <button className={primaryCls} onClick={() => go('sound')}>
              It is still paired
            </button>
          </>
        )}
        {step === 'sound' && (
          <>
            <p>Without this, all sound of the phone comes out of the PC.</p>
            <Steps>
              <li>In the phone’s Bluetooth settings, tap the gear next to the PC’s name.</li>
              <li>Turn off “Audio” (or “Media audio”) and “Calls”.</li>
            </Steps>
            <Note>Keep the phone and the PC paired.</Note>
            <button className={primaryCls} onClick={() => go('restart')}>
              Next
            </button>
          </>
        )}
        {step === 'restart' && (
          <>
            <p>Chrome finds the PC only after a restart. This closes the deck, so read it first:</p>
            <Steps>
              <li>Open the phone’s Settings → Apps → Chrome.</li>
              <li>Tap “Force stop” and confirm.</li>
              <li>Open the deck again. This guide continues by itself.</li>
            </Steps>
            <button className={secondaryCls} onClick={() => go('choose')}>
              I already did this
            </button>
          </>
        )}
        {step === 'choose' && (
          <>
            <p>Chrome shows a list. Tap your PC, then “Connect”.</p>
            <button className={primaryCls} onClick={() => void choose()}>
              Choose PC
            </button>
          </>
        )}
        {step === 'test' && (
          <>
            <p>The deck now connects by Bluetooth once. You can leave the cable in.</p>
            <button className={primaryCls} disabled={testing} onClick={test}>
              {testing ? 'Connecting by Bluetooth…' : 'Test Bluetooth'}
            </button>
          </>
        )}
        {problem === 'failed' ? (
          <Problem>
            <p>
              No answer over Bluetooth. Check that Bluetooth is on, on the phone and on the PC, and
              that they are near each other. Then test again.
            </p>
            <p>Is the PC still under “Paired devices” on the phone? If not, pair again.</p>
            <button className={secondaryCls} onClick={() => go('pair')}>
              Pair again
            </button>
            <button className={secondaryCls} onClick={() => void choose()}>
              Choose the PC again
            </button>
          </Problem>
        ) : (
          problem && <Problem>{problem}</Problem>
        )}
      </div>
    </Sheet>
  );
}
