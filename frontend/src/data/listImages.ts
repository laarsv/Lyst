/** Pictures for lists (public/list-<id>.svg).
 *
 *  A picture is stored as its emoji + colour in the list's `icon`/`color`, so
 *  places that only show an emoji (Heute, search, public link) always match.
 *  `also` maps emojis from the former free symbol picker to a picture. */
import type { ListType } from '@/types';

export interface ListImage {
  id: string;
  label: string;
  emoji: string;
  color: string;
  also?: string[];
}

export const LIST_IMAGES: ListImage[] = [
  { id: 'shopping', label: 'Einkauf', emoji: '🛒', color: '#00c896', also: ['🛍️', '🥕', '🍞', '🥛', '🧀', '🍎', '🥩', '🐟'] },
  { id: 'packing', label: 'Reise', emoji: '🎒', color: '#2e7d6b', also: ['🧳', '✈️', '⛰️', '🏕️', '🏨', '🚗', '🌍'] },
  { id: 'checklist', label: 'Checkliste', emoji: '✅', color: '#00c896' },
  { id: 'custom', label: 'Notizen', emoji: '📋', color: '#5e7a8a', also: ['📝'] },
  { id: 'sell', label: 'Verkaufen', emoji: '🏷️', color: '#e87a2b' },
  { id: 'gift', label: 'Geschenke', emoji: '🎁', color: '#e05252' },
  { id: 'party', label: 'Feier', emoji: '🎉', color: '#c2528e', also: ['🎂', '🍾', '🎆', '🥂'] },
  { id: 'christmas', label: 'Weihnachten', emoji: '🎄', color: '#2e7d6b' },
  { id: 'beach', label: 'Strand', emoji: '🏖️', color: '#f0b04a', also: ['🏝️'] },
  { id: 'clean', label: 'Haushalt', emoji: '🧹', color: '#4a8bc2', also: ['🏠', '🧺', '🧴'] },
  { id: 'tools', label: 'Werkzeug', emoji: '🔧', color: '#e05252' },
  { id: 'garden', label: 'Garten', emoji: '🪴', color: '#5e8a4e', also: ['💐'] },
  { id: 'kids', label: 'Kinder', emoji: '🧸', color: '#c9933c', also: ['👨‍👩‍👧', '👶', '🍼'] },
  { id: 'books', label: 'Lernen', emoji: '📚', color: '#a44848' },
  { id: 'sport', label: 'Sport', emoji: '⚽', color: '#2e7d6b', also: ['🏃', '🚴', '🏊'] },
  { id: 'work', label: 'Arbeit', emoji: '💻', color: '#4a8bc2', also: ['💼', '📊', '📅'] },
];

export const imageForIcon = (icon: string | null | undefined) =>
  LIST_IMAGES.find((i) => i.emoji === icon || i.also?.includes(icon ?? ''));

/** The list's picture; without a matching emoji the default of its type. */
export const listImage = (icon: string | null | undefined, type: ListType) =>
  imageForIcon(icon) ?? LIST_IMAGES.find((i) => i.id === type.toLowerCase())!;

export const listImageUrl = (image: ListImage) => `/list-${image.id}.svg`;
