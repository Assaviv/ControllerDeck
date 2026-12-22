import { readFileSync } from 'node:fs';

/**
 * The package with the udev rules for phones over USB, by the names in /etc/os-release. Undefined
 * on Fedora, where systemd's own rules are all there is, and where we don't know.
 */
export function usbRulesPackage(osRelease: string): string | undefined {
  const names = [...osRelease.matchAll(/^(?:ID|ID_LIKE)="?([^"\n]*)"?$/gm)].flatMap((m) =>
    m[1]!.split(' '),
  );
  if (names.includes('arch')) return 'android-udev';
  if (names.includes('debian')) return 'android-sdk-platform-tools-common';
  return undefined;
}

let known: { name?: string } | undefined;

/** For this PC, read once. */
export function thisUsbRulesPackage(): string | undefined {
  if (!known) {
    try {
      known = { name: usbRulesPackage(readFileSync('/etc/os-release', 'utf8')) };
    } catch {
      known = {};
    }
  }
  return known.name;
}
