import { lazy, Suspense, useEffect, useState } from 'react';
import { Rail, TabBar } from './components/Nav';
import { LockScreen } from './components/LockScreen';
import { ErrorBoundary } from './components/ErrorBoundary';
import { useAuth } from './cloud/authStore';
import { db } from './db';
import { ensurePlacesMigrated } from './places';
import { writesInFlight } from './security/writeGate';
import { useVault } from './security/vault';
import { hasStoragePressure, STORAGE_PRESSURE_EVENT } from './storage/quota';
import { useApp } from './store/app';
import { useSettings } from './store/settings';
import { Mono, phoneChrome, tabBarInset, useViewport } from './ui/bits';
import { loadPlay } from './ui/playCode';
import { RAIL_WIDTH } from './ui/viewport';
import { ConfirmHost, ToastHost } from './ui/kit';

/** Every kit component in light and dark, at #kit. Development builds only. */
const KitPage = import.meta.env.DEV ? lazy(() => import('./screens/KitPage')) : null;
import { Library } from './screens/Library';
import { Story } from './screens/Story';
import { Cast } from './screens/Cast';
import { Locations } from './screens/Locations';
import { Profile } from './screens/Profile';
import { Settings } from './screens/Settings';
import { Onboard } from './screens/Onboard';
import { LegalOverlay } from './screens/Legal';

export default function App() {
  const screen = useApp((s) => s.screen);
  const go = useApp((s) => s.go);
  const layout = useApp((s) => s.layout);
  const currentWorldId = useApp((s) => s.currentWorldId);
  const { band, keyboardOpen } = useViewport();
  const phone = phoneChrome(band);
  const tabsVisible = phone && !keyboardOpen;
  const vaultEnabled = useVault((v) => v.enabled);
  const vaultLocked = useVault((v) => v.enabled && v.locked);
  const readMode = screen === 'story' && layout === 'read' && !!currentWorldId;
  const initAuth = useAuth((s) => s.init);
  const [storagePressure, setStoragePressure] = useState(() => hasStoragePressure());

  useEffect(() => {
    void initAuth();
  }, [initAuth]);

  const playOn = useSettings((s) => s.playBeta === true);
  useEffect(() => {
    if (playOn) loadPlay().catch(() => undefined);
  }, [playOn]);

  useEffect(() => {
    if (!currentWorldId || vaultLocked) return;
    const id = currentWorldId;
    let cancelled = false;
    void db.worlds.get(id).then(async (world) => {
      if (cancelled) return;
      if (!world) {
        useApp.getState().closeWorldIf(id);
        return;
      }
      // Older worlds: fold flat areas into the place tree, once.
      await ensurePlacesMigrated(id);
    }).catch(() => undefined);
    return () => { cancelled = true; };
  }, [currentWorldId, vaultLocked]);

  useEffect(() => {
    if (!vaultEnabled || vaultLocked) return;
    const IDLE_MS = 15 * 60 * 1000;
    const HIDDEN_MS = 5 * 60 * 1000;
    let idle = 0;
    let hidden = 0;
    const lock = () => {
      if (writesInFlight()) {
        idle = window.setTimeout(lock, 30_000);
        return;
      }
      // A failed lock (storage full) keeps the app open; try again shortly rather than fail silently.
      useVault.getState().lock().catch(() => { idle = window.setTimeout(lock, 30_000); });
    };
    const bump = () => {
      window.clearTimeout(idle);
      idle = window.setTimeout(lock, IDLE_MS);
    };
    const onVis = () => {
      window.clearTimeout(hidden);
      if (document.visibilityState === 'hidden') hidden = window.setTimeout(lock, HIDDEN_MS);
      else bump();
    };
    const events = ['pointerdown', 'keydown', 'touchstart', 'input'] as const;
    for (const event of events) window.addEventListener(event, bump, { passive: true });
    document.addEventListener('visibilitychange', onVis);
    bump();
    return () => {
      window.clearTimeout(idle);
      window.clearTimeout(hidden);
      for (const event of events) window.removeEventListener(event, bump);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [vaultEnabled, vaultLocked]);

  useEffect(() => {
    const refresh = () => setStoragePressure(hasStoragePressure());
    window.addEventListener(STORAGE_PRESSURE_EVENT, refresh);
    window.addEventListener('storage', refresh);
    return () => {
      window.removeEventListener(STORAGE_PRESSURE_EVENT, refresh);
      window.removeEventListener('storage', refresh);
    };
  }, []);

  // Light, dark, or the device's choice, on <html> so tokens and the browser's own controls follow.
  const appearance = useApp((s) => s.display.appearance);
  useEffect(() => {
    const root = document.documentElement;
    if (appearance === 'system') root.removeAttribute('data-theme');
    else root.setAttribute('data-theme', appearance);
  }, [appearance]);

  const [kitOpen, setKitOpen] = useState(() => !!KitPage && window.location.hash === '#kit');
  useEffect(() => {
    if (!KitPage) return;
    const onHash = () => setKitOpen(window.location.hash === '#kit');
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  if (vaultLocked) return <><LockScreen /><ConfirmHost /></>;
  if (kitOpen && KitPage) return <Suspense fallback={null}><KitPage /></Suspense>;

  return (
    <div className="app-shell" style={{
      position: 'relative', background: 'var(--ink)',
      color: 'var(--paper)', overflowX: 'hidden',
      display: 'flex', flexDirection: 'column'
    }}>
      <div className="horizon-wash" style={{
        position: 'fixed', inset: 0, pointerEvents: 'none', zIndex: 0
      }} />

      {storagePressure && screen !== 'profile' && (
        <div style={{
          flexShrink: 0, position: 'relative', zIndex: 40,
          borderBottom: '1px solid var(--focus)',
          background: 'var(--page)',
          padding: '10px 16px', display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap'
        }}>
          <Mono style={{ fontSize: 10, color: 'var(--accent-strong)' }}>Storage pressure</Mono>
          <div style={{ flex: 1, minWidth: 180, fontSize: 12.5, lineHeight: 1.45, color: 'var(--paper)' }}>
            This browser is low on space. Back up now — worlds or keys can fail to save.
          </div>
          <button className="btn-primary" style={{ padding: '7px 12px', fontSize: 12 }} onClick={() => go('profile')}>
            Open Profile
          </button>
        </div>
      )}

      <div style={{
        position: 'relative', zIndex: 1, flex: 1, minHeight: 0,
        display: phone || readMode ? 'flex' : 'grid',
        flexDirection: phone || readMode ? 'column' : undefined,
        gridTemplateColumns: phone || readMode ? undefined : `${RAIL_WIDTH}px minmax(0, 1fr)`,
        paddingBottom: tabsVisible ? tabBarInset(true) : 0
      }}>
        {!phone && !readMode && <Rail />}
        <main style={{
          minWidth: 0, minHeight: 0, flex: 1, position: 'relative', zIndex: 1,
          display: 'flex', flexDirection: 'column', overflow: 'auto'
        }}>
          <ErrorBoundary resetKey={screen} onHome={() => go('library')}>
          {screen === 'library' && <Library />}
          {screen === 'story' && <Story />}
          {screen === 'cast' && <Cast />}
          {screen === 'locations' && <Locations />}
          {screen === 'profile' && <Profile />}
          {screen === 'settings' && <Settings />}
          {screen === 'onboard' && <Onboard />}
          </ErrorBoundary>
        </main>
      </div>

      {tabsVisible && <TabBar />}
      <LegalOverlay />
      <ConfirmHost />
      <ToastHost bottomInset={tabsVisible ? tabBarInset(true) : '0px'} />
    </div>
  );
}
