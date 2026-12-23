import { useEffect, useState } from 'react';
import type { ClaudeUsageValue, ClaudeValue } from '@controllerdeck/protocol';
import { ClaudeAlertsEngine, type AlertSettings } from '../state/claudeAlerts';
import { useConfig } from '../state/config';
import { pcNow, useStateKey } from '../state/status';

/** Lets the tap that woke the page finish: its own vibration would cut the alert's off. */
const AFTER_GESTURE_MS = 500;

/**
 * Runs `fn` now, or after the page's first gesture. Chrome neither vibrates nor plays before
 * that, and a limit alert comes only once, so it must not be spent on a page nobody touched.
 */
function onceActive(fn: () => void): () => void {
  if (navigator.userActivation?.hasBeenActive !== false) {
    fn();
    return () => {};
  }
  const events = ['pointerup', 'click', 'keydown'];
  let timer: number | undefined;
  const check = () => {
    if (!navigator.userActivation.hasBeenActive) return;
    stop();
    timer = window.setTimeout(fn, AFTER_GESTURE_MS);
  };
  const stop = () => {
    window.clearTimeout(timer);
    for (const e of events) window.removeEventListener(e, check, true);
  };
  for (const e of events) window.addEventListener(e, check, true);
  return stop;
}

/**
 * The alerts about Claude, on every page and once however many Claude tiles there are (09/04).
 * Renders nothing; a component of its own so that Claude's frequent news don't render the deck.
 * Silent while the app is hidden or the layout is edited, because it asks for nothing then.
 */
export function ClaudeAlerts({ settings }: { settings: AlertSettings }) {
  const [engine] = useState(() => new ClaudeAlertsEngine());
  // Before the effects that bring news.
  useEffect(() => engine.use(settings), [engine, settings]);

  const editing = useConfig((s) => s.draft !== null);
  const { alertDone, alertNeedsInput, alertSubagent, alertError, alertLimit } = settings;
  const anySession = alertDone || alertNeedsInput || alertSubagent || alertError;
  const sessions = useStateKey(anySession && !editing ? 'claude' : null);
  // The PC starts a `claude` process every few minutes for this one.
  const usage = useStateKey(alertLimit && !editing ? 'claude.usage' : null);

  useEffect(() => engine.sessions(sessions as ClaudeValue | undefined), [engine, sessions]);
  useEffect(() => {
    if (usage === undefined) return engine.usage(undefined, 0);
    return onceActive(() => engine.usage(usage as ClaudeUsageValue, pcNow()));
  }, [engine, usage]);
  useEffect(() => () => engine.stop(), [engine]);
  return null;
}
