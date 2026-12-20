import { EventEmitter } from 'node:events';
import type { Context, WindowInfo } from '@controllerdeck/protocol';

/**
 * Current active-window context. Emits `change` (with the `context` message)
 * only when shell availability or the window's wmClass/appId/title change.
 * Id/workspace-only changes are stored silently, so new clients still get them.
 */
export class ContextStore extends EventEmitter<{ change: [Context] }> {
  private shellAvailable = false;
  private window: WindowInfo | null = null;

  /** `appName` fills `window.appName` (main.ts looks it up in the .desktop files). */
  constructor(private readonly appName?: (w: WindowInfo) => string | null) {
    super();
  }

  get available(): boolean {
    return this.shellAvailable;
  }

  message(): Context {
    return { type: 'context', shellAvailable: this.shellAvailable, window: this.window };
  }

  update(shellAvailable: boolean, window: WindowInfo | null): void {
    if (!shellAvailable) window = null;
    if (window && this.appName) window = { ...window, appName: this.appName(window) };
    const changed = shellAvailable !== this.shellAvailable || !sameApp(this.window, window);
    this.shellAvailable = shellAvailable;
    this.window = window;
    if (changed) this.emit('change', this.message());
  }
}

function sameApp(a: WindowInfo | null, b: WindowInfo | null): boolean {
  if (!a || !b) return a === b;
  return a.wmClass === b.wmClass && a.appId === b.appId && a.title === b.title;
}
