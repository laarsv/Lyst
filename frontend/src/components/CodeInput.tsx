import { useState, type CSSProperties } from 'react';
import clsx from 'clsx';
import { CODE_LENGTH, codeDigits } from '@/lib/loginCode';

export type CodeState = 'typing' | 'checking' | 'ok' | 'wrong';

const SLOTS = Array.from({ length: CODE_LENGTH }, (_, i) => i);

const BOX: Record<CodeState, string> = {
  typing: 'border-line bg-surface text-ink',
  checking: 'border-brand/40 bg-brand-50 text-brand-700 code-wave',
  ok: 'border-brand bg-brand text-white code-ok',
  wrong: 'border-danger bg-danger-50 text-danger',
};

/**
 * Six boxes for the sign-in code. They are display only (aria-hidden); ONE real, transparent
 * input lies on top — only then do paste, the phone keyboard's code suggestion and screen
 * readers work. Animations live in index.css (`code-*`).
 */
export function CodeInput({
  value,
  state = 'typing',
  onChange,
}: {
  value: string;
  state?: CodeState;
  onChange: (digits: string) => void;
}) {
  const [focus, setFocus] = useState(false);
  const typing = state === 'typing';

  return (
    <div className={clsx('relative', state === 'wrong' && 'code-shake')}>
      <div aria-hidden="true" className="flex gap-1.5 sm:gap-2">
        {SLOTS.map((i) => {
          const digit = value[i];
          const active = typing && focus && i === value.length;
          return (
            <span
              key={i}
              style={{ '--slot': i } as CSSProperties}
              className={clsx(
                'flex h-14 min-w-0 flex-1 items-center justify-center rounded-ctl border font-mono text-2xl transition duration-150',
                i === CODE_LENGTH / 2 && 'ml-1.5 sm:ml-2',
                BOX[state],
                active && 'scale-105 !border-brand ring-2 ring-brand/60',
                typing && digit && '!border-brand/50',
              )}
            >
              {digit ? <span className="code-digit">{digit}</span> : null}
              {active ? <span className="code-caret h-6 w-0.5 rounded-full bg-brand" /> : null}
            </span>
          );
        })}
      </div>
      {/* No maxLength: a pasted "123 456" would be cut off. Not disabled while checking,
          or the phone keyboard closes. */}
      <input
        required
        autoFocus
        inputMode="numeric"
        autoComplete="one-time-code"
        aria-label="Code aus der Mail"
        className="code-input absolute inset-0 h-full w-full cursor-text text-base"
        value={value}
        onChange={(e) => typing && onChange(codeDigits(e.target.value))}
        onFocus={() => setFocus(true)}
        onBlur={() => setFocus(false)}
        // The caret is invisible, so it always sits at the end.
        onSelect={(e) => {
          const t = e.currentTarget;
          if (t.selectionStart === t.selectionEnd && t.selectionEnd !== t.value.length) {
            t.setSelectionRange(t.value.length, t.value.length);
          }
        }}
      />
    </div>
  );
}
