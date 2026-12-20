import { Globe, type LucideIcon } from 'lucide-react';

export interface TileDef {
  id: string;
  label: string;
  icon: LucideIcon;
  action: { connector: string; params: Record<string, unknown> };
}

// Hard-coded until the config store and builder land (feature 03).
export const TILES: TileDef[] = [
  {
    id: 'google',
    label: 'Google',
    icon: Globe,
    action: { connector: 'web.open', params: { url: 'https://www.google.com' } },
  },
];
