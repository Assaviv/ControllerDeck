import { z } from 'zod';
import type { AppInfo } from '../../platform/platform.js';

/**
 * The id of an app on this PC. Its form differs per PC and a layout can come from another one,
 * so only length and control characters are checked here. The platform checks the id itself, and
 * that the app is installed, before it starts anything.
 */
export const appId = (max: number) =>
  z
    .string()
    .min(1)
    .max(max)
    // eslint-disable-next-line no-control-regex
    .refine((id) => !/[\u0000-\u001f\u007f-\u009f]/.test(id), 'Not an app id');

export const appOption = (a: AppInfo) => ({
  value: a.id,
  label: a.name.slice(0, 200),
  ...(a.icon && a.icon.length <= 512 ? { icon: a.icon } : {}),
});
