let wanted = false;
let sentinel: WakeLockSentinel | null = null;

async function acquire(): Promise<void> {
  if (!wanted || sentinel || document.visibilityState !== 'visible') return;
  if (!('wakeLock' in navigator)) return;
  try {
    sentinel = await navigator.wakeLock.request('screen');
    sentinel.addEventListener('release', () => {
      sentinel = null;
    });
  } catch {
    // Denied (e.g. battery saver). Retried on the next visibility change.
  }
}

/** The browser drops the lock whenever the page is hidden, so request it again on return. */
document.addEventListener('visibilitychange', () => void acquire());

export async function setKeepAwake(on: boolean): Promise<void> {
  wanted = on;
  if (on) {
    await acquire();
  } else if (sentinel) {
    await sentinel.release();
    sentinel = null;
  }
}
