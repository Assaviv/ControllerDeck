import { useEffect, useState } from 'react';
import { socket, type ConnState } from './net/socket';
import { loadSettings, useSettings } from './device/settings';
import { setVibrationEnabled } from './device/haptics';
import { setKeepAwake } from './device/wakelock';
import { ConnectionBadge } from './ui/ConnectionBadge';
import { Grid, isTileDragging, type PageTarget } from './ui/Grid';
import { isDeckPressed, PageDeck } from './ui/PageDeck';
import {
  activePages,
  followEditSessions,
  navStore,
  pageIndex,
  profileOfPage,
  useNav,
  viewedProfile,
} from './state/nav';
import { SettingsSheet } from './ui/SettingsSheet';
import { useAuth } from './net/auth';
import { PairingScreen } from './ui/PairingScreen';
import { ChangedElsewhereBanner } from './ui/ChangedElsewhereBanner';
import { initConfigSync, useConfig } from './state/config';
import { initPromptSync } from './state/prompt';
import { initCatalogSync } from './state/catalog';
import { PromptSheet } from './ui/PromptSheet';
import { OutputSheet } from './ui/OutputSheet';
import { EditableDeck } from './builder/EditableDeck';
import { focusStore, initFocusSync } from './state/focus';
import { createAutoSwitch } from './state/rules';
import { StatusTile } from './ui/StatusTile';
import { FocusPopup } from './ui/FocusPopup';
import { replacePage } from './builder/layout';

// Before the first render, so `useConfig` has a store and the cached config starts loading.
const configStore = initConfigSync(socket);
initPromptSync(socket);
initCatalogSync(socket);
initFocusSync(socket);
// Discarding an edit puts back the page this device showed before editing.
followEditSessions(configStore, navStore);
// Context rules: show the page for the PC's focused app. Settings are read per event, so
// the toggle applies at once. Never while a finger is on the deck (swipe, tile drag).
const autoSwitch = createAutoSwitch({
  focus: focusStore,
  config: configStore,
  nav: navStore,
  enabled: () => loadSettings().autoSwitch,
  busy: () => isDeckPressed() || isTileDragging(),
});

export function App() {
  const [conn, setConn] = useState<ConnState>(socket.state);
  const [settings, update] = useSettings();
  const [showSettings, setShowSettings] = useState(false);
  const auth = useAuth();
  const config = useConfig((s) => s.config);
  const stale = useConfig((s) => s.stale);
  const edit = useConfig((s) => s.edit);
  const quickSave = useConfig((s) => s.quickSave);
  const navProfileId = useNav((s) => s.profileId);
  const pageByProfile = useNav((s) => s.pageByProfile);
  const nav = { profileId: navProfileId, pageByProfile };
  // What this phone shows: its own profile and page (local, never written to the PC).
  const profile = viewedProfile(config, nav);
  const pages = activePages(config, nav);
  const index = pageIndex(config, nav);
  const page = pages[index];
  const canEdit = auth.phase === 'ready' && !stale && !!page;

  useEffect(() => {
    const off = socket.onState(setConn);
    socket.start();
    return () => {
      off();
    };
  }, []);

  /** A manual switch: show it, and hold auto-switch off for a while (only if it changed). */
  const go = (profileId: string, pageId?: string) => {
    const store = navStore.getState();
    const samePage = !pageId || store.pageByProfile[profileId] === pageId;
    if (profile?.id === profileId && samePage) return;
    autoSwitch.noteManual();
    if (pageId) store.setPage(profileId, pageId);
    else store.setProfile(profileId);
  };

  /** A `flow.page` button: go to the page (and its profile), or to a profile. Page wins. */
  const navigate = (t: PageTarget): boolean => {
    if (!config) return false;
    if (t.pageId) {
      const owner = profileOfPage(config, t.pageId);
      if (!owner) return false;
      go(owner, t.pageId);
      return true;
    }
    if (!t.profileId || !config.profiles.some((p) => p.id === t.profileId)) return false;
    go(t.profileId);
    return true;
  };

  useEffect(() => setVibrationEnabled(settings.vibration), [settings.vibration]);
  useEffect(() => void setKeepAwake(settings.keepAwake), [settings.keepAwake]);

  return (
    <div className="flex h-full flex-col">
      {/* No header: settings, connection and the focused app live in the grid's status cell. */}
      {!page && (
        <header className="px-4 pt-3">
          <ConnectionBadge state={conn} />
        </header>
      )}
      <ChangedElsewhereBanner />
      <main className="min-h-0 flex-1">
        {auth.phase === 'pairing' ? (
          <PairingScreen {...auth} connected={conn === 'open'} />
        ) : page ? (
          // Offline or before the live config arrives: the cached grid, greyed out.
          <EditableDeck canEdit={canEdit}>
            <PageDeck
              pages={pages}
              index={index}
              onIndex={(i) => profile && go(profile.id, pages[i]!.id)}
              render={(p) => (
                <Grid
                  page={p}
                  disabled={auth.phase !== 'ready' || stale}
                  onReorder={(next) => config && quickSave(replacePage(config, next.id, next))}
                  onNavigate={navigate}
                  status={(style) => (
                    <StatusTile conn={conn} style={style} onOpen={() => setShowSettings(true)} />
                  )}
                />
              )}
            />
          </EditableDeck>
        ) : (
          <p className="p-6 text-center text-slate-400">Loading…</p>
        )}
      </main>
      {showSettings && (
        <SettingsSheet
          conn={conn}
          profiles={config?.profiles.map((p) => ({ id: p.id, name: p.name })) ?? []}
          activeProfileId={profile?.id}
          // Local to this phone, so it works offline too (from the cached config).
          onProfile={config ? (id) => go(id) : undefined}
          settings={settings}
          update={update}
          onClose={() => setShowSettings(false)}
          onEdit={
            canEdit
              ? () => {
                  edit();
                  setShowSettings(false);
                }
              : undefined
          }
        />
      )}
      <FocusPopup />
      <PromptSheet />
      <OutputSheet />
    </div>
  );
}
