import type { SavedWalk } from '../types/tour';

const STORAGE_KEY = 'promenade_saved_walks_v1';

export function loadSavedWalks(): SavedWalk[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (w): w is SavedWalk =>
        w &&
        typeof w.id === 'string' &&
        typeof w.title === 'string' &&
        Array.isArray(w.placeIds) &&
        w.center &&
        typeof w.center.lat === 'number' &&
        typeof w.center.lng === 'number'
    );
  } catch {
    return [];
  }
}

export function persistSavedWalks(walks: SavedWalk[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(walks));
  } catch {
    // Ignore storage quota errors
  }
}
