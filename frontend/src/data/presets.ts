import type { ListType } from '@/types';

interface Preset {
  emoji: string;
  color: string;
}

/** The four list types as the create/filter UI shows them. Icon + colour
 *  mirror DEFAULT_PRESET_FOR_TYPE below, so a type card previews exactly what
 *  the new list will look like. */
export const LIST_TYPES: { v: ListType; label: string; icon: string; color: string }[] = [
  { v: 'SHOPPING', label: 'Einkauf', icon: '🛒', color: '#00c896' },
  { v: 'PACKING', label: 'Packliste', icon: '🎒', color: '#2e7d6b' },
  { v: 'CHECKLIST', label: 'Checkliste', icon: '✅', color: '#00c896' },
  { v: 'CUSTOM', label: 'Eigene', icon: '📋', color: '#5e7a8a' },
];

export const DEFAULT_PRESET_FOR_TYPE: Record<string, Preset> = {
  SHOPPING: { emoji: '🛒', color: '#00c896' },
  PACKING: { emoji: '🎒', color: '#2e7d6b' },
  CHECKLIST: { emoji: '✅', color: '#00c896' },
  CUSTOM: { emoji: '📋', color: '#5e7a8a' },
};
