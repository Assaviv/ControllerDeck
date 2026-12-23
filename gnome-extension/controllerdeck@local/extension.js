// ControllerDeck GNOME Shell extension.
//
// Kept deliberately small: it reports the focused window and carries out
// window actions over the session D-Bus. All logic lives in the daemon.

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';

import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

const BUS_NAME = 'org.controllerdeck.Shell';
const OBJECT_PATH = '/org/controllerdeck/Shell';
const VERSION = '1';
const DEBOUNCE_MS = 100;

const INTERFACE_XML = `
<node>
  <interface name="org.controllerdeck.Shell">
    <signal name="ActiveWindowChanged">
      <arg name="json" type="s"/>
    </signal>
    <method name="GetActiveWindow">
      <arg name="json" type="s" direction="out"/>
    </method>
    <method name="ListWindows">
      <arg name="json" type="s" direction="out"/>
    </method>
    <method name="FocusWindow">
      <arg name="id" type="t" direction="in"/>
      <arg name="ok" type="b" direction="out"/>
    </method>
    <method name="FocusApp">
      <arg name="appId" type="s" direction="in"/>
      <arg name="ok" type="b" direction="out"/>
    </method>
    <method name="CycleApp">
      <arg name="appId" type="s" direction="in"/>
      <arg name="ok" type="b" direction="out"/>
    </method>
    <method name="MoveToWorkspace">
      <arg name="id" type="t" direction="in"/>
      <arg name="ws" type="i" direction="in"/>
      <arg name="ok" type="b" direction="out"/>
    </method>
    <method name="SwitchWorkspace">
      <arg name="ws" type="i" direction="in"/>
      <arg name="ok" type="b" direction="out"/>
    </method>
    <method name="WindowAction">
      <arg name="id" type="t" direction="in"/>
      <arg name="action" type="s" direction="in"/>
      <arg name="ok" type="b" direction="out"/>
    </method>
    <property name="Version" type="s" access="read"/>
  </interface>
</node>`;

// Before GNOME 49 maximize() and unmaximize() want to be told the directions. The
// functions say themselves how many arguments they take.
const inBothDirections = (w, method) =>
    w[method].length > 0 ? w[method](Meta.MaximizeFlags.BOTH) : w[method]();

const WINDOW_ACTIONS = {
    maximize: w => inBothDirections(w, 'maximize'),
    unmaximize: w => inBothDirections(w, 'unmaximize'),
    minimize: w => w.minimize(),
    close: w => w.delete(global.get_current_time()),
    fullscreen: w => (w.is_fullscreen() ? w.unmake_fullscreen() : w.make_fullscreen()),
};

function isListable(w) {
    return w && !w.skip_taskbar && w.get_window_type() === Meta.WindowType.NORMAL;
}

function describe(w) {
    if (!w)
        return null;
    const app = Shell.WindowTracker.get_default().get_window_app(w);
    const ws = w.is_on_all_workspaces() ? -1 : (w.get_workspace()?.index() ?? -1);
    return {
        id: Number(w.get_id()),
        wmClass: w.get_wm_class() ?? null,
        appId: app?.get_id() ?? null,
        title: w.get_title() ?? '',
        workspace: ws,
    };
}

// All normal windows on all workspaces, most recently used first.
function listWindows() {
    const windows = global.display.get_tab_list(Meta.TabList.NORMAL_ALL, null);
    return windows.filter((w, i, a) => isListable(w) && a.indexOf(w) === i);
}

function findWindow(id) {
    return listWindows().find(w => Number(w.get_id()) === id) ?? null;
}

function lookupApp(appId) {
    if (!appId)
        return null;
    const appSys = Shell.AppSystem.get_default();
    return appSys.lookup_app(appId) ??
        (appId.endsWith('.desktop') ? null : appSys.lookup_app(`${appId}.desktop`));
}

// Raise the app's most recent window, or launch the app when it has none. Not
// app.activate() for a running app: called over D-Bus there is no user event,
// so focus-stealing prevention leaves the window behind (it returned true and
// nothing happened). Main.activateWindow, as FocusWindow uses, does raise it.
function focusOrLaunch(app) {
    const recent = listWindows().find(w => app.get_windows().includes(w));
    if (recent)
        Main.activateWindow(recent);
    else
        app.activate();
}

function validWorkspace(ws) {
    return Number.isInteger(ws) && ws >= 0 && ws < global.workspace_manager.get_n_workspaces();
}

// Run fn; on exception, log and return fallback so nothing throws into the shell.
function safe(name, fallback, fn) {
    try {
        return fn();
    } catch (e) {
        console.error(`[controllerdeck] ${name} failed: ${e}\n${e?.stack ?? ''}`);
        return fallback;
    }
}

class DeckService {
    get Version() {
        return VERSION;
    }

    GetActiveWindow() {
        return safe('GetActiveWindow', '', () =>
            JSON.stringify(describe(global.display.get_focus_window())));
    }

    ListWindows() {
        return safe('ListWindows', '', () => JSON.stringify(listWindows().map(describe)));
    }

    FocusWindow(id) {
        return safe('FocusWindow', false, () => {
            const w = findWindow(id);
            if (!w)
                return false;
            Main.activateWindow(w);
            return true;
        });
    }

    // Focuses the app's most recent window, or launches it.
    FocusApp(appId) {
        return safe('FocusApp', false, () => {
            const app = lookupApp(appId);
            if (!app)
                return false;
            focusOrLaunch(app);
            return true;
        });
    }

    // If the focused window belongs to the app, go to its next window (stable
    // id order, so repeated presses visit every window); otherwise FocusApp.
    CycleApp(appId) {
        return safe('CycleApp', false, () => {
            const app = lookupApp(appId);
            if (!app)
                return false;
            const windows = app.get_windows().filter(isListable)
                .sort((a, b) => Number(a.get_id()) - Number(b.get_id()));
            const focused = global.display.get_focus_window();
            const idx = windows.indexOf(focused);
            if (idx === -1 || windows.length < 2) {
                focusOrLaunch(app);
                return true;
            }
            Main.activateWindow(windows[(idx + 1) % windows.length]);
            return true;
        });
    }

    MoveToWorkspace(id, ws) {
        return safe('MoveToWorkspace', false, () => {
            const w = findWindow(id);
            if (!w || !validWorkspace(ws))
                return false;
            w.change_workspace_by_index(ws, false);
            return true;
        });
    }

    SwitchWorkspace(ws) {
        return safe('SwitchWorkspace', false, () => {
            if (!validWorkspace(ws))
                return false;
            global.workspace_manager.get_workspace_by_index(ws)
                .activate(global.get_current_time());
            return true;
        });
    }

    WindowAction(id, action) {
        return safe('WindowAction', false, () => {
            if (!Object.hasOwn(WINDOW_ACTIONS, action))
                return false;
            const w = findWindow(id);
            if (!w)
                return false;
            WINDOW_ACTIONS[action](w);
            return true;
        });
    }
}

export default class ControllerDeckExtension extends Extension {
    enable() {
        this._service = new DeckService();
        this._dbusImpl = Gio.DBusExportedObject.wrapJSObject(INTERFACE_XML, this._service);
        this._exported = false;
        this._debounceId = 0;
        this._lastJson = null;
        this._trackedWindow = null;
        this._windowSignals = [];

        this._ownerId = Gio.bus_own_name(
            Gio.BusType.SESSION,
            BUS_NAME,
            Gio.BusNameOwnerFlags.NONE,
            connection => {
                safe('export', null, () => {
                    this._dbusImpl.export(connection, OBJECT_PATH);
                    this._exported = true;
                });
            },
            null,
            () => console.warn(`[controllerdeck] lost or could not own ${BUS_NAME}`));

        this._focusId = global.display.connect('notify::focus-window', () => {
            this._trackFocusedWindow();
            this._scheduleEmit();
        });
        this._trackFocusedWindow();
    }

    disable() {
        if (this._focusId) {
            global.display.disconnect(this._focusId);
            this._focusId = 0;
        }
        this._untrackWindow();
        if (this._debounceId) {
            GLib.source_remove(this._debounceId);
            this._debounceId = 0;
        }
        if (this._exported) {
            this._dbusImpl.unexport();
            this._exported = false;
        }
        if (this._ownerId) {
            Gio.bus_unown_name(this._ownerId);
            this._ownerId = 0;
        }
        this._dbusImpl = null;
        this._service = null;
    }

    _trackFocusedWindow() {
        safe('trackFocusedWindow', null, () => {
            const w = global.display.get_focus_window();
            if (w === this._trackedWindow)
                return;
            this._untrackWindow();
            if (!w)
                return;
            this._trackedWindow = w;
            this._windowSignals = [
                w.connect('notify::title', () => this._scheduleEmit()),
                // Drop handlers before the window object goes away.
                w.connect('unmanaging', () => this._untrackWindow()),
            ];
        });
    }

    _untrackWindow() {
        if (this._trackedWindow) {
            for (const id of this._windowSignals)
                this._trackedWindow.disconnect(id);
        }
        this._trackedWindow = null;
        this._windowSignals = [];
    }

    _scheduleEmit() {
        if (this._debounceId)
            return;
        this._debounceId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, DEBOUNCE_MS, () => {
            this._debounceId = 0;
            this._emitActiveWindow();
            return GLib.SOURCE_REMOVE;
        });
    }

    _emitActiveWindow() {
        safe('emitActiveWindow', null, () => {
            if (!this._exported)
                return;
            const json = JSON.stringify(describe(global.display.get_focus_window()));
            if (json === this._lastJson)
                return;
            this._lastJson = json;
            this._dbusImpl.emit_signal('ActiveWindowChanged', new GLib.Variant('(s)', [json]));
        });
    }
}
