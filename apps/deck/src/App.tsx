import { useEffect, useState } from 'react';
import { Settings as Gear } from 'lucide-react';
import { socket, type ConnState } from './net/socket';
import { useSettings } from './device/settings';
import { setVibrationEnabled } from './device/haptics';
import { setKeepAwake } from './device/wakelock';
import { ConnectionBadge } from './ui/ConnectionBadge';
import { Grid } from './ui/Grid';
import { SettingsSheet } from './ui/SettingsSheet';
import { TILES } from './ui/tiles';
import { useAuth } from './net/auth';
import { PairingScreen } from './ui/PairingScreen';
import { ContextLine } from './ui/ContextLine';

export function App() {
  const [conn, setConn] = useState<ConnState>(socket.state);
  const [settings, update] = useSettings();
  const [showSettings, setShowSettings] = useState(false);
  const auth = useAuth();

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
      <header className="flex items-center justify-between px-4 pt-3">
        <ConnectionBadge state={conn} />
        <button aria-label="Settings" className="p-2" onClick={() => setShowSettings(true)}>
          <Gear className="h-6 w-6" />
        </button>
      </header>
      {auth.phase === 'ready' && <ContextLine />}
      <main className="flex-1">
        {auth.phase === 'pairing' ? (
          <PairingScreen {...auth} connected={conn === 'open'} />
        ) : (
          <Grid tiles={TILES} disabled={auth.phase !== 'ready'} />
        )}
      </main>
      {showSettings && (
        <SettingsSheet settings={settings} update={update} onClose={() => setShowSettings(false)} />
      )}
    </div>
  );
}
