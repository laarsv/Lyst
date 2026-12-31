import { useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { LIST_IMAGES, listImageUrl, type ListImage } from '@/data/listImages';

/** Shows the current picture; tapping it unfolds all pictures to choose from. */
export function ListImagePicker({ value, onChange, disabled }: {
  value: ListImage;
  onChange: (image: ListImage) => void;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <button type="button" aria-expanded={open} disabled={disabled} onClick={() => setOpen(!open)}
        className="w-full flex items-center gap-3 p-2 rounded-xl border border-line text-left hover:bg-page">
        <img src={listImageUrl(value)} alt="" className="w-28 rounded-lg" />
        <span className="flex-1 min-w-0">
          <span className="block text-sm font-medium">{value.label}</span>
          <span className="block text-xs text-muted">{disabled ? 'Speichert…' : 'Bild ändern'}</span>
        </span>
        <ChevronDown size={18} className={`text-muted shrink-0 transition ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <div role="group" aria-label="Bild auswählen" className="grid grid-cols-3 gap-2 mt-2">
          {LIST_IMAGES.map((image) => (
            <button key={image.id} type="button" aria-pressed={image.id === value.id} disabled={disabled}
              onClick={() => { setOpen(false); onChange(image); }}
              className={`min-w-0 p-1 rounded-xl border text-xs transition ${
                image.id === value.id ? 'border-brand bg-brand-50 text-brand-700' : 'border-line hover:bg-page'
              }`}>
              <img src={listImageUrl(image)} alt="" className="w-full rounded-lg" />
              <span className="block truncate py-1">{image.label}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
