import { useSyncExternalStore } from 'react';
import { useApp } from '../store/app';

const query = '(prefers-color-scheme: dark)';

function subscribe(onChange: () => void) {
  const mq = window.matchMedia?.(query);
  mq?.addEventListener('change', onChange);
  return () => mq?.removeEventListener('change', onChange);
}

const systemDark = () => !!window.matchMedia?.(query).matches;

/** Light or dark as the screen shows it now: the person's choice, or the device's. */
export function useColorMode(): 'light' | 'dark' {
  const appearance = useApp((s) => s.display.appearance);
  const dark = useSyncExternalStore(subscribe, systemDark, () => false);
  if (appearance === 'system') return dark ? 'dark' : 'light';
  return appearance;
}
