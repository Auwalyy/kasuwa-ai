'use client';

import { useSyncExternalStore } from 'react';

const subscribe = (onChange: () => void) => {
  window.addEventListener('hashchange', onChange);
  return () => window.removeEventListener('hashchange', onChange);
};
const read = () => new URLSearchParams(window.location.hash.slice(1)).get('token') ?? '';

/** Reads `#token=` from an emailed link. Returns null while rendering on the server. */
export const useLinkToken = (): string | null =>
  useSyncExternalStore<string | null>(subscribe, read, () => null);
