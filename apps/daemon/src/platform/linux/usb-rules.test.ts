import { expect, it } from 'vitest';
import { usbRulesPackage } from './usb-rules.js';

it.each([
  [
    'NAME="Ubuntu"\nID=ubuntu\nID_LIKE=debian\nVERSION_ID="24.04"',
    'android-sdk-platform-tools-common',
  ],
  ['ID=debian', 'android-sdk-platform-tools-common'],
  ['ID=linuxmint\nID_LIKE="ubuntu debian"', 'android-sdk-platform-tools-common'],
  ['NAME="Arch Linux"\nID=arch', 'android-udev'],
  ['ID=fedora\nVARIANT_ID=workstation', undefined],
  ['', undefined],
])('%j → %s', (osRelease, name) => {
  expect(usbRulesPackage(osRelease)).toBe(name);
});
