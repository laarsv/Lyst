// What the service worker keeps for offline use: lists, notes, recipes, photos. It belongs to the
// signed-in person, so it goes when the session ends. App files (lyst-static, precache) stay.
const APP_FILES = 'lyst-static';

export async function clearCachedData(): Promise<void> {
  if (typeof caches === 'undefined') return;
  try {
    const names = (await caches.keys()).filter((n) => n.startsWith('lyst-') && n !== APP_FILES);
    await Promise.all(names.map((n) => caches.delete(n)));
  } catch {
    /* storage blocked: then nothing was cached either */
  }
}
