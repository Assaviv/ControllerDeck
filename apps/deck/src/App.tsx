import { useEffect, useState } from 'react';
import { socket, type ConnState } from './net/socket';
import { useSettings } from './device/settings';
import { setVibrationEnabled } from './device/haptics';
import { setKeepAwake } from './device/wakelock';
import { ConnectionBadge } from './ui/ConnectionBadge';
import { Grid } from './ui/Grid';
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
import { initFocusSync } from './state/focus';
import { StatusTile } from './ui/StatusTile';
import { FocusPopup } from './ui/FocusPopup';
import { currentPage, replacePage } from './builder/layout';

// Before the first render, so `useConfig` has a store and the cached config starts loading.
initConfigSync(socket);
initPromptSync(socket);
initCatalogSync(socket);
initFocusSync(socket);

export function App() {
  const [conn, setConn] = useState<ConnState>(socket.state);
  const [settings, update] = useSettings();
  const [showSettings, setShowSettings] = useState(false);
  const auth = useAuth();
  const config = useConfig((s) => s.config);
  const stale = useConfig((s) => s.stale);
  const edit = useConfig((s) => s.edit);
  const quickSave = useConfig((s) => s.quickSave);
  const page = currentPage(config);
  const canEdit = auth.phase === 'ready' && !stale && !!page;

  useEffect(() => {
    const off = socket.onState(setConn);
    socket.start();
    return () => {
      off();
    };
  }, []);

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
            <Grid
              page={page}
              disabled={auth.phase !== 'ready' || stale}
              onReorder={(next) => config && quickSave(replacePage(config, next.id, next))}
              status={(style) => (
                <StatusTile conn={conn} style={style} onOpen={() => setShowSettings(true)} />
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
