import {
  Globe,
  Search,
  Terminal,
  Bot,
  ArrowLeft,
  ArrowRight,
  Code,
  Folder,
  Play,
  Pause,
  Volume2,
  Square,
  type LucideIcon,
} from 'lucide-react';

// Tile `icon` names → lucide icons. The icon picker (03/04) grows this list.
const ICONS: Record<string, LucideIcon> = {
  globe: Globe,
  search: Search,
  terminal: Terminal,
  bot: Bot,
  'arrow-left': ArrowLeft,
  'arrow-right': ArrowRight,
  code: Code,
  folder: Folder,
  play: Play,
  pause: Pause,
  volume: Volume2,
  square: Square,
};

export function iconFor(name: string | undefined): LucideIcon | undefined {
  return name ? ICONS[name] : undefined;
}
