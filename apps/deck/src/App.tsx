import { useCallback, useEffect, useMemo, useState } from 'react';
import { useStore } from 'zustand';
import { socket, type ConnState } from './net/socket';
import { loadSettings, useSettings } from './device/settings';
import { setVibrationEnabled } from './device/haptics';
import { initSound, setEffectsVolume } from './device/sound';
import { initVoice, setVoice, setVoiceVolume } from './device/voice';
import { setKeepAwake } from './device/wakelock';
import { ConnectionBadge } from './ui/ConnectionBadge';
import { isTileDragging, type PageTarget } from './ui/Grid';
import { DeckPage } from './ui/DeckPage';
import { isDeckPressed, PageDeck } from './ui/PageDeck';
import {
  activePages,
  followEditSessions,
  navStore,
  openFolders,
  pageIndex,
  profileOfPage,
  shownPage,
  useNav,
  viewedProfile,
} from './state/nav';
import { useFolderHistory } from './state/folderHistory';
import { SettingsSheet } from './ui/SettingsSheet';
import { BluetoothSetup } from './ui/BluetoothSetup';
import { openSetup, resumeSetup } from './device/bluetoothSetup';
import { useAuth } from './net/auth';
import { PairingScreen } from './ui/PairingScreen';
import { ChangedElsewhereBanner } from './ui/ChangedElsewhereBanner';
import { initConfigSync, useConfig } from './state/config';
import { initPromptSync } from './state/prompt';
import { initCatalogSync, useCatalog } from './state/catalog';
import { initStatusSync } from './state/status';
import { initClaudeAskSync } from './state/claudeAsk';
import { AddonsSheet } from './ui/AddonsSheet';
import { ManageSheet } from './ui/manage/ManageSheet';
import { enabledTypes, setAddonEnabled } from './tiles/registry';
import { PromptSheet } from './ui/PromptSheet';
import { Notice } from './ui/Notice';
import { OutputSheet } from './ui/OutputSheet';
import { EditableDeck, type RulesRequest } from './builder/EditableDeck';
import { addRule, ruleForWindow } from './builder/contextRules';
import { AutoMark } from './ui/AutoMark';
import { focusStore, initFocusSync, useFocus } from './state/focus';
import { appKeyOf, createAutoSwitch } from './state/rules';
import { StatusTile } from './ui/StatusTile';
import { FocusPopup } from './ui/FocusPopup';
import { ClaudeListSheet } from './ui/ClaudeListSheet';
import { ClaudePopup } from './ui/ClaudePopup';
import { ClaudeAlerts } from './ui/ClaudeAlerts';
import { replacePage } from './builder/layout';

// Before the first render, so `useConfig` has a store and the cached config starts loading.
const configStore = initConfigSync(socket);
initPromptSync(socket);
initCatalogSync(socket);
initFocusSync(socket);
initStatusSync(socket);
initClaudeAskSync(socket);
initSound();
initVoice();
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

// Moving from Bluetooth back to the cable waits for all of these.
socket.busy = () => {
  const { draft, savingRev } = configStore.getState();
  return draft !== null || savingRev !== null || isDeckPressed() || isTileDragging();
};

export function App() {
  const [conn, setConn] = useState<ConnState>(socket.state);
  const [settings, update] = useSettings();
  const [showSettings, setShowSettings] = useState(false);
  const [showAddons, setShowAddons] = useState(false);
  const [showManage, setShowManage] = useState(false);
  const [showSetup, setShowSetup] = useState(resumeSetup);
  const auth = useAuth();
  const config = useConfig((s) => s.config);
  const stale = useConfig((s) => s.stale);
  const edit = useConfig((s) => s.edit);
  const quickSave = useConfig((s) => s.quickSave);
  const saving = useConfig((s) => s.savingRev !== null);
  const pcTileTypes = useCatalog((s) => s.tileTypes);
  const enabled = useMemo(() => enabledTypes(config), [config]);
  const navProfileId = useNav((s) => s.profileId);
  const pageByProfile = useNav((s) => s.pageByProfile);
  const nav = { profileId: navProfileId, pageByProfile };
  // What this phone shows: its own profile and page (local, never written to the PC).
  const profile = viewedProfile(config, nav);
  const pages = activePages(config, nav);
  const index = pageIndex(config, nav);
  const page = pages[index];
  const folders = useNav((s) => s.folders);
  useFolderHistory(
    useConfig((s) => openFolders(shownPage(s.draft ?? s.config, nav), folders).length),
  );
  const canEdit = auth.phase === 'ready' && !stale && !!page;
  const focused = useFocus((s) => s.ctx?.window ?? null);
  const mark = useStore(autoSwitch.mark, (s) => s.mark);
  // Only while the page an automatic switch chose is still the one on screen.
  const autoMark = mark && mark.profileId === profile?.id && mark.pageId === page?.id ? mark : null;
  const [rulesRequest, setRulesRequest] = useState<RulesRequest | null>(null);
  const rulesOpened = useCallback(() => setRulesRequest(null), []);

  /**
   * Settings → "Add rule for this window": edit mode with a new rule for the focused app
   * showing the current page, and the Rules sheet open on it to pick the page. Discard
   * drops it like any other edit.
   */
  const addRuleForWindow = () => {
    if (!page || !focused) return;
    configStore.getState().edit();
    const draft = configStore.getState().draft;
    if (!draft) return;
    const next = addRule(draft, ruleForWindow(focused, page.id));
    if (next) configStore.getState().setDraft(next);
    // A full rule list: the sheet still opens, without a new card to focus.
    setRulesRequest({ focusRule: next ? next.contextRules.length - 1 : undefined });
    setShowSettings(false);
  };

  // Before the effect that starts the socket: set to the cable, it must not look for Bluetooth.
  useEffect(() => socket.setMode(settings.connection), [settings.connection]);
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
    // Already there: only an open folder is in the way.
    if (profile?.id === profileId && samePage) return store.setFolders([]);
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
  useEffect(() => setEffectsVolume(settings.effectsVolume), [settings.effectsVolume]);
  useEffect(() => setVoiceVolume(settings.voiceVolume), [settings.voiceVolume]);
  useEffect(() => setVoice(settings.voiceURI), [settings.voiceURI]);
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
          <EditableDeck canEdit={canEdit} openRules={rulesRequest} onRulesOpened={rulesOpened}>
            <PageDeck
              pages={pages}
              index={index}
              hint={autoMark && <AutoMark app={autoMark.app} />}
              onIndex={(i) => profile && go(profile.id, pages[i]!.id)}
              render={(p) => (
                <DeckPage
                  page={p}
                  disabled={auth.phase !== 'ready' || stale}
                  onReorder={(next) => config && quickSave(replacePage(config, next.id, next))}
                  onNavigate={navigate}
                  enabled={enabled}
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
          onAddRule={canEdit && focused && appKeyOf(focused) ? addRuleForWindow : undefined}
          onAddons={() => setShowAddons(true)}
          onManage={
            auth.phase === 'ready'
              ? () => {
                  setShowManage(true);
                  setShowSettings(false);
                }
              : undefined
          }
          bluetoothAllowed={config ? config.settings.bluetooth === true : undefined}
          onBluetoothSetup={() => {
            // The guide starts on the cable, and ends with Bluetooth taking over without it.
            update({ connection: 'auto' });
            openSetup();
            setShowSetup(true);
            setShowSettings(false);
          }}
        />
      )}
      {showSetup && auth.phase !== 'pairing' && (
        <BluetoothSetup
          link={socket}
          ready={auth.phase === 'ready'}
          onClose={() => setShowSetup(false)}
        />
      )}
      {/* Gone once this device is revoked (it shows the pairing screen then). */}
      {showManage && auth.phase === 'ready' && (
        <ManageSheet
          link={socket}
          onClose={() => setShowManage(false)}
          // Set to Bluetooth only, this phone would not even use the cable.
          onBluetoothOff={() =>
            settings.connection === 'bluetooth' && update({ connection: 'auto' })
          }
        />
      )}
      {showAddons && (
        <AddonsSheet
          config={config}
          pcTypes={pcTileTypes}
          // Config-wide, so saved to the PC at once (like a tile reorder), one change at a time.
          onToggle={
            canEdit && !saving && config
              ? (type, on) => quickSave(setAddonEnabled(config, type, on))
              : undefined
          }
          onClose={() => setShowAddons(false)}
        />
      )}
      {settings.focusPopup && <FocusPopup />}
      <PromptSheet />
      <OutputSheet />
      <Notice />
      <ClaudeListSheet />
      <ClaudePopup />
      <ClaudeAlerts settings={settings} />
    </div>
  );
}
