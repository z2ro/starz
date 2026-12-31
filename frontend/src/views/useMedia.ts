import { useSyncExternalStore } from 'react';

/** Follows a media query, for a layout that CSS alone cannot change. */
export function useMedia(query: string) {
  return useSyncExternalStore(notify => {
    const media = window.matchMedia(query);
    media.addEventListener('change', notify);
    return () => media.removeEventListener('change', notify);
  }, () => window.matchMedia(query).matches);
}
