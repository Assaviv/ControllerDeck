import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { chmod, readFile, rename, writeFile } from 'node:fs/promises';
import { z } from 'zod';

const DeviceRecord = z.object({
  deviceId: z.string(),
  name: z.string(),
  /** hex sha256 of the token. The token itself is never stored. */
  tokenHash: z.string().regex(/^[0-9a-f]{64}$/),
  createdAt: z.string(),
  lastSeen: z.string(),
  /** May answer Claude's requests (09/05). Anything but `true` in the file counts as no. */
  claudeAnswers: z.literal(true).optional().catch(undefined),
});
type DeviceRecord = z.infer<typeof DeviceRecord>;
const DevicesFile = z.object({ devices: z.array(DeviceRecord) });

export type DeviceInfo = Omit<DeviceRecord, 'tokenHash'>;

const sha256 = (s: string) => createHash('sha256').update(s, 'utf8').digest();

/** Paired devices in `devices.json` (mode 0600, written atomically). */
export class DeviceStore {
  private saving: Promise<void> = Promise.resolve();

  private constructor(
    private readonly file: string,
    private devices: DeviceRecord[],
  ) {}

  static async open(file: string): Promise<DeviceStore> {
    let devices: DeviceRecord[] = [];
    try {
      devices = DevicesFile.parse(JSON.parse(await readFile(file, 'utf8'))).devices;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
    }
    return new DeviceStore(file, devices);
  }

  list(): DeviceInfo[] {
    return this.devices.map(({ tokenHash: _h, ...info }) => info);
  }

  /** Returns the deviceId whose token hash matches, else null. Constant-time per comparison. */
  verify(token: string): string | null {
    const hash = sha256(token);
    let match: string | null = null;
    for (const d of this.devices) {
      const stored = Buffer.from(d.tokenHash, 'hex');
      if (stored.length === hash.length && timingSafeEqual(stored, hash)) match = d.deviceId;
    }
    return match;
  }

  /** Creates a device and returns its token. This is the only time the token exists. */
  async add(name: string): Promise<{ deviceId: string; token: string }> {
    const token = randomBytes(32).toString('base64url');
    const now = new Date().toISOString();
    const deviceId = randomUUID();
    this.devices.push({
      deviceId,
      name,
      tokenHash: sha256(token).toString('hex'),
      createdAt: now,
      lastSeen: now,
    });
    await this.save();
    return { deviceId, token };
  }

  async touch(deviceId: string): Promise<void> {
    const d = this.devices.find((x) => x.deviceId === deviceId);
    if (!d) return;
    d.lastSeen = new Date().toISOString();
    await this.save();
  }

  async revoke(deviceId: string): Promise<boolean> {
    const before = this.devices.length;
    this.devices = this.devices.filter((d) => d.deviceId !== deviceId);
    if (this.devices.length === before) return false;
    await this.save();
    return true;
  }

  mayAnswerClaude(deviceId: string): boolean {
    return this.devices.some((d) => d.deviceId === deviceId && d.claudeAnswers === true);
  }

  /** False when the device isn't paired (any more). */
  async setClaudeAnswers(deviceId: string, on: boolean): Promise<boolean> {
    const d = this.devices.find((x) => x.deviceId === deviceId);
    if (!d) return false;
    if (on) d.claudeAnswers = true;
    else delete d.claudeAnswers;
    await this.save();
    return true;
  }

  private save(): Promise<void> {
    const write = async () => {
      const tmp = `${this.file}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
      const body = JSON.stringify({ devices: this.devices }, null, 2) + '\n';
      await writeFile(tmp, body, { mode: 0o600, flag: 'wx' });
      await rename(tmp, this.file);
      await chmod(this.file, 0o600);
    };
    this.saving = this.saving.then(write, write);
    return this.saving;
  }
}
