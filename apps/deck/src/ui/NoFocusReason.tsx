import { useCatalog } from '../state/catalog';

/** Why the PC can't say which window has the focus. On GNOME that is always the extension. */
export function NoFocusReason() {
  const why = useCatalog((s) => s.byId('window.action')?.unavailable);
  return <>{!why || why.startsWith('GNOME') ? 'GNOME extension not available' : why}</>;
}
