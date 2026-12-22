import { fileURLToPath } from 'node:url';

/** The built PWA. Resolves the same from `src/` (tsx) and `dist/` (node). */
export const defaultDeckDir = fileURLToPath(new URL('../../deck/dist', import.meta.url));
