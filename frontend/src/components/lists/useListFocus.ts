import { useEffect, useState } from 'react';

export function useListFocus() {
  const [active, setActive] = useState(false);
  useEffect(() => {
    if (!active) return;
    let disposed = false;
    let lock: WakeLockSentinel | undefined;
    const acquire = async () => {
      if (document.hidden || !navigator.wakeLock || (lock && !lock.released)) return;
      try {
        lock = await navigator.wakeLock.request('screen');
        if (disposed) await lock.release();
      } catch {
        // Some devices disable screen wake locks in low power mode.
      }
    };
    const close = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setActive(false);
    };
    void acquire();
    document.addEventListener('visibilitychange', acquire);
    document.addEventListener('keydown', close);
    return () => {
      disposed = true;
      void lock?.release();
      document.removeEventListener('visibilitychange', acquire);
      document.removeEventListener('keydown', close);
    };
  }, [active]);
  return [active, setActive] as const;
}
