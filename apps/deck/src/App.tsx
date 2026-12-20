import { useEffect, useState } from 'react';
import { socket, type ConnState } from './net/socket';
import { loadSettings, useSettings } from './device/settings';
import { setVibrationEnabled } from './device/haptics';
import { setKeepAwake } from './device/wakelock';
import { ConnectionBadge } from './ui/ConnectionBadge';
import { Grid, type PageTarget } from './ui/Grid';
import { PageDeck } from './ui/PageDeck';
import { activePages, navStore, pageIndex, profileOfPage, useNav } from './state/nav';
import { setActiveProfile } from './builder/pages';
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
import type { Config } from '@controllerdeck/protocol';

// Before the first render, so `useConfig` has a store and the cached config starts loading.
const configStore = initConfigSync(socket);
initPromptSync(socket);
initCatalogSync(socket);
initFocusSync(socket);
// Context rules: show the page for the PC's focused app. Settings are read per event, so
// the toggle applies at once.
const autoSwitch = createAutoSwitch({
  focus: focusStore,
  config: configStore,
  nav: navStore,
  enabled: () => loadSettings().autoSwitch,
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
  const pageByProfile = useNav((s) => s.pageByProfile);
  const pages = activePages(config);
  const index = pageIndex(config, pageByProfile);
  const page = pages[index];
  const canEdit = auth.phase === 'ready' && !stale && !!page;

  useEffect(() => {
    const off = socket.onState(setConn);
    socket.start();
    return () => {
      off();
    };
  }, []);

  const showPage = (profileId: string, pageId: string) =>
    navStore.getState().setPage(profileId, pageId);

  /** Switches the active profile (saved in the config, so it survives a reload). */
  const switchProfile = (c: Config, profileId: string): boolean => {
    if (c.activeProfileId === profileId) return true;
    const next = setActiveProfile(c, profileId);
    return !!next && quickSave(next);
  };

  /** A `flow.page` button: go to the page (and its profile), or to a profile. */
  const navigate = (t: PageTarget): boolean => {
    if (!config) return false;
    autoSwitch.noteManual();
    if (t.pageId) {
      const owner = profileOfPage(config, t.pageId);
      if (!owner || !switchProfile(config, owner)) return false;
      showPage(owner, t.pageId);
      return true;
    }
    return !!t.profileId && switchProfile(config, t.profileId);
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
              onIndex={(i) => {
                if (!config) return;
                autoSwitch.noteManual();
                showPage(config.activeProfileId, pages[i]!.id);
              }}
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
          activeProfileId={config?.activeProfileId}
          onProfile={
            config && !stale && auth.phase === 'ready'
              ? (id) => switchProfile(config, id)
              : undefined
          }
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
