import type { WindowActionName } from '../../platform.js';

// The JavaScript that KWin runs for us (07/03). KWin gives a script `workspace`, `callDBus` and
// `QTimer`. Every name used here was checked on the Plasma versions in the spec.

/** Dots are needed: a name without one in `callDBus` has crashed KWin (KDE bug 494869). */
export const DAEMON_NAME = 'org.controllerdeck.Daemon';
export const DAEMON_PATH = '/org/controllerdeck/Daemon';

/** What a script says about a window. Text from outside: windows.ts checks it. */
export interface RawWindow {
  id: string;
  desktopFile: string;
  wmClass: string;
  title: string;
  workspace: number;
}

export type Command =
  | { do: 'list' }
  | { do: 'focus'; id: string }
  | { do: 'move'; id: string; ws: number }
  | { do: 'switch'; ws: number }
  | { do: 'action'; id: string; action: WindowActionName };

const WINDOW_ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const ACTIONS: readonly string[] = [
  'maximize',
  'unmaximize',
  'minimize',
  'close',
  'fullscreen',
] satisfies WindowActionName[];

/** Everything in a command that can come from a phone. */
const isValid = (c: Command) =>
  (!('id' in c) || WINDOW_ID.test(c.id)) &&
  (!('ws' in c) || (Number.isInteger(c.ws) && c.ws >= 0 && c.ws < 100)) &&
  (!('action' in c) || ACTIONS.includes(c.action));

/** A value as JavaScript source. The two characters are line ends there, but not in JSON. */
export const literal = (value: unknown) =>
  JSON.stringify(value).replaceAll('\u2028', '\\u2028').replaceAll('\u2029', '\\u2029');

const COMMON = `
function report(value) {
  callDBus(${literal(DAEMON_NAME)}, ${literal(DAEMON_PATH)}, ${literal(DAEMON_NAME)}, 'Report',
    TOKEN, JSON.stringify(value));
}
// Not the panel, the desktop, notifications and the like.
function isApp(w) {
  return !!w && !w.deleted && !w.specialWindow && !w.popupWindow;
}
function idOf(w) {
  return String(w.internalId).replace(/[{}]/g, '');
}
function describe(w) {
  return {
    id: idOf(w),
    desktopFile: String(w.desktopFileName || '').slice(0, 256),
    wmClass: String(w.resourceClass || '').slice(0, 256),
    title: String(w.captionNormal || '').slice(0, 1024),
    workspace: w.onAllDesktops ? -1 : workspace.desktops.indexOf(w.desktops[0]),
  };
}
`;

/**
 * Stays loaded and reports the focused window: `{ window }` at the start and on every change,
 * at most ten times a second. A program can change its title much more often.
 */
const WATCHER = `
var last = '';
var followed = null;
var timer = new QTimer();
timer.singleShot = true;
timer.interval = 100;
function send() {
  var w = workspace.activeWindow;
  var now = { window: isApp(w) ? describe(w) : null };
  var text = JSON.stringify(now);
  if (text === last) return;
  last = text;
  report(now);
}
function soon() {
  if (!timer.active) timer.start();
}
var SIGNALS = ['captionNormalChanged', 'desktopFileNameChanged', 'windowClassChanged', 'desktopsChanged'];
function follow(w) {
  if (followed) {
    // It may be gone already.
    try { SIGNALS.forEach(function (s) { followed[s].disconnect(soon); }); } catch (e) {}
  }
  followed = isApp(w) ? w : null;
  if (followed) SIGNALS.forEach(function (s) { followed[s].connect(soon); });
  soon();
}
try {
  if (typeof workspace.windowList !== 'function') throw new Error('not Plasma 6');
  timer.timeout.connect(send);
  workspace.windowActivated.connect(follow);
  follow(workspace.activeWindow);
  send();
} catch (e) {
  report({ error: String(e) });
}
`;

/** Carries out COMMAND and reports `{ result }`, or `{ error }`. */
const RUNNER = `
function find(id) {
  return workspace.windowList().find(function (w) { return isApp(w) && idOf(w) === id; });
}
var ACTIONS = {
  maximize: function (w) { w.setMaximize(true, true); },
  unmaximize: function (w) { w.setMaximize(false, false); },
  minimize: function (w) { w.minimized = true; },
  close: function (w) { w.closeWindow(); },
  fullscreen: function (w) { w.fullScreen = !w.fullScreen; },
};
function run(c) {
  if (c.do === 'list') {
    // From the top one down: the closest KWin has to "last used first".
    var all = workspace.stackingOrder.filter(function (w) { return isApp(w) && !w.skipTaskbar; });
    var active = workspace.activeWindow;
    return {
      windows: all.reverse().slice(0, 200).map(describe),
      active: isApp(active) ? describe(active) : null,
    };
  }
  var desktop = workspace.desktops[c.ws];
  if (c.do === 'switch') {
    if (!desktop) return false;
    workspace.currentDesktop = desktop;
    return true;
  }
  var w = find(c.id);
  if (!w) return false;
  if (c.do === 'focus') {
    w.minimized = false;
    workspace.activeWindow = w;
  } else if (c.do === 'move') {
    if (!desktop) return false;
    w.desktops = [desktop];
  } else {
    ACTIONS[c.action](w);
  }
  return true;
}
try {
  report({ result: run(COMMAND) });
} catch (e) {
  report({ error: String(e) });
}
`;

export const watcherScript = (token: string) =>
  `const TOKEN = ${literal(token)};\n${COMMON}${WATCHER}`;

/** Undefined when a value isn't one that a command may have. */
export const commandScript = (token: string, command: Command) =>
  isValid(command)
    ? `const TOKEN = ${literal(token)};\nconst COMMAND = ${literal(command)};\n${COMMON}${RUNNER}`
    : undefined;
