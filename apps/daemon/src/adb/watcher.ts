import type { Readable } from 'node:stream';
import { execa } from 'execa';
import type { FastifyBaseLogger } from 'fastify';
import { run as defaultRun, type Runner } from '../exec.js';
import { NO_PERMISSIONS, TrackDevicesParser, type AdbDevice } from './parser.js';

export interface AdbDeviceState {
  serial: string;
  state: string;
  model?: string;
  reverse: boolean;
}

export interface TrackProcess {
  stdout: Readable;
  /** Settles when the process exits, for any reason. */
  exited: Promise<unknown>;
  kill(): void;
}

export interface AdbWatcherOptions {
  port: number;
  log: Pick<FastifyBaseLogger, 'info' | 'warn' | 'error'>;
  run?: Runner;
  spawnTrack?: () => TrackProcess;
  minBackoffMs?: number;
  maxBackoffMs?: number;
}

const SAFE_SERIAL = /^[A-Za-z0-9._:][A-Za-z0-9._:-]*$/;

function spawnAdbTrack(): TrackProcess {
  const child = execa('adb', ['track-devices', '-l'], {
    buffer: false,
    reject: false,
    stdin: 'ignore',
    stderr: 'ignore',
  });
  return { stdout: child.stdout, exited: child, kill: () => child.kill() };
}

/**
 * Watches `adb track-devices` and keeps `adb reverse tcp:PORT tcp:PORT` in place for every
 * authorized phone, so `localhost:PORT` on the phone reaches this daemon over USB.
 */
export class AdbWatcher {
  private readonly devices = new Map<string, AdbDeviceState>();
  private readonly run: Runner;
  private readonly spawnTrack: () => TrackProcess;
  private readonly minBackoff: number;
  private readonly maxBackoff: number;
  private backoff: number;
  private child: TrackProcess | null = null;
  private restartTimer: NodeJS.Timeout | undefined;
  private stopped = false;

  constructor(private readonly opts: AdbWatcherOptions) {
    this.run = opts.run ?? defaultRun;
    this.spawnTrack = opts.spawnTrack ?? spawnAdbTrack;
    this.minBackoff = opts.minBackoffMs ?? 1000;
    this.maxBackoff = opts.maxBackoffMs ?? 30_000;
    this.backoff = this.minBackoff;
  }

  /** Devices and whether the reverse tunnel is active (for status / devices screen, 03/07). */
  get adbState(): AdbDeviceState[] {
    return [...this.devices.values()].map((d) => ({ ...d }));
  }

  start(): void {
    this.stopped = false;
    this.spawn();
  }

  async stop(): Promise<void> {
    this.stopped = true;
    clearTimeout(this.restartTimer);
    this.child?.kill();
    this.child = null;
    const port = `tcp:${this.opts.port}`;
    await Promise.all(
      [...this.devices.values()]
        .filter((d) => d.reverse)
        .map((d) =>
          this.run('adb', ['-s', d.serial, 'reverse', '--remove', port]).catch(() => undefined),
        ),
    );
    this.devices.clear();
  }

  private spawn(): void {
    const parser = new TrackDevicesParser();
    let child: TrackProcess;
    try {
      child = this.spawnTrack();
    } catch (err) {
      this.opts.log.error({ err }, 'failed to start adb track-devices');
      this.scheduleRestart();
      return;
    }
    this.child = child;
    child.stdout.on('data', (chunk: Buffer) => {
      try {
        for (const snapshot of parser.push(chunk)) {
          this.backoff = this.minBackoff; // healthy again
          void this.applySnapshot(snapshot);
        }
      } catch (err) {
        this.opts.log.warn({ err }, 'bad adb output; restarting watcher');
        child.kill();
      }
    });
    void child.exited.then(() => {
      if (this.child !== child) return;
      this.child = null;
      // adb restarted or died: tunnels are gone, so forget them and re-apply on reconnect.
      this.devices.clear();
      if (!this.stopped) {
        this.opts.log.warn({ retryMs: this.backoff }, 'adb track-devices exited');
        this.scheduleRestart();
      }
    });
  }

  private scheduleRestart(): void {
    if (this.stopped) return;
    clearTimeout(this.restartTimer);
    this.restartTimer = setTimeout(() => this.spawn(), this.backoff);
    this.backoff = Math.min(this.backoff * 2, this.maxBackoff);
  }

  /** Exposed for tests. */
  async applySnapshot(snapshot: AdbDevice[]): Promise<void> {
    const seen = new Set<string>();
    const work: Promise<void>[] = [];
    for (const dev of snapshot) {
      // Without permission adb may not know the serial (`????????????`); it is only shown then.
      if (!SAFE_SERIAL.test(dev.serial) && dev.state !== NO_PERMISSIONS) continue;
      seen.add(dev.serial);
      const prev = this.devices.get(dev.serial);
      const next: AdbDeviceState = {
        serial: dev.serial,
        state: dev.state,
        model: dev.attrs.model,
        reverse: prev?.state === dev.state ? prev.reverse : false,
      };
      this.devices.set(dev.serial, next);
      if (dev.state === 'device') {
        if (!next.reverse) work.push(this.reverse(next));
      } else if (prev?.state !== dev.state) {
        this.opts.log.warn(
          { serial: dev.serial, state: dev.state },
          dev.state === 'unauthorized'
            ? 'phone not authorized: accept the USB debugging prompt on the phone'
            : dev.state === NO_PERMISSIONS
              ? 'no permission to use the phone: a udev rule is missing'
              : 'phone not ready',
        );
      }
    }
    for (const serial of this.devices.keys()) {
      if (!seen.has(serial)) {
        this.devices.delete(serial);
        this.opts.log.info({ serial }, 'phone disconnected');
      }
    }
    await Promise.all(work);
  }

  private async reverse(dev: AdbDeviceState): Promise<void> {
    const port = `tcp:${this.opts.port}`;
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        await this.run('adb', ['-s', dev.serial, 'reverse', port, port]);
        const current = this.devices.get(dev.serial);
        if (current?.state === 'device') current.reverse = true;
        this.opts.log.info({ serial: dev.serial, model: dev.model }, `adb reverse ${port} active`);
        return;
      } catch (err) {
        this.opts.log.warn({ err, serial: dev.serial, attempt }, 'adb reverse failed');
        if (this.stopped || this.devices.get(dev.serial)?.state !== 'device') return;
        await new Promise((r) => setTimeout(r, 500 * attempt));
      }
    }
  }
}
