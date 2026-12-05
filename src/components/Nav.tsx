import { useLiveQuery } from 'dexie-react-hooks';
import type { ReactNode } from 'react';
import { db } from '../db';
import { useApp, type Screen } from '../store/app';
import { resolveModel, useSettings } from '../store/settings';
import { useSyncMeta } from '../sync/engine';
import { TAB_LABEL_MIN, useViewport } from '../ui/bits';
import { AlertIcon, BookIcon, cx, PeopleIcon, PersonIcon, PlaceIcon, SettingsIcon, ShelfIcon } from '../ui/kit';
import { Cover, lookOf } from '../ui/worldLook';

const OPEN_WORLD_FIRST = 'Open a world first.';

const WORLD_ITEMS: Array<{ label: string; screen: Screen; icon: ReactNode }> = [
  { label: 'Story', screen: 'story', icon: <BookIcon size={18} /> },
  { label: 'Characters', screen: 'cast', icon: <PeopleIcon size={18} /> },
  { label: 'Places', screen: 'locations', icon: <PlaceIcon size={18} /> }
];
const APP_ITEMS: Array<{ label: string; screen: Screen; icon: ReactNode }> = [
  { label: 'Worlds', screen: 'library', icon: <ShelfIcon size={18} /> },
  { label: 'Settings', screen: 'settings', icon: <SettingsIcon size={18} /> },
  { label: 'Profile', screen: 'profile', icon: <PersonIcon size={18} /> }
];

function NavItem({ label, icon, active, onClick }: { label: string; icon: ReactNode; active: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-current={active ? 'page' : undefined}
      onClick={onClick}
      className={cx(
        'ui-control flex w-full items-center gap-3 h-9 px-3 rounded-md border-0 text-sm text-left cursor-pointer transition-colors duration-150',
        active ? 'bg-surface-2 text-fg font-medium' : 'bg-transparent text-fg-muted hover:bg-surface-2 hover:text-fg'
      )}
    >
      <span className={active ? 'text-accent' : ''}>{icon}</span>
      {label}
    </button>
  );
}

export function Rail() {
  const screen = useApp((s) => s.screen);
  const go = useApp((s) => s.go);
  const currentWorldId = useApp((s) => s.currentWorldId);
  const proseModel = useSettings((s) => s.proseModel);
  const world = useLiveQuery(
    async () => (currentWorldId ? (await db.worlds.get(currentWorldId)) ?? null : null),
    [currentWorldId]
  );
  const hasModel = !!resolveModel(world?.proseModel ?? proseModel);
  const syncError = useSyncMeta((s) => s.error);

  return (
    <nav aria-label="Main" className="sticky top-0 h-full min-h-0 overflow-auto flex flex-col gap-6 border-r border-line bg-canvas px-4 py-6">
      <div className="px-2 font-display text-xl text-fg">Small Worlds</div>

      {world && (
        <div className="flex flex-col gap-1">
          <button
            type="button"
            onClick={() => go('story')}
            className="ui-control flex items-center gap-3 w-full p-2 rounded-md border-0 bg-transparent text-left cursor-pointer hover:bg-surface-2"
          >
            <div className="w-10 shrink-0"><Cover look={lookOf(world)} title={world.title} motifSize={20} bare /></div>
            <div className="flex flex-col min-w-0">
              <span className="text-xs text-fg-muted">Open world</span>
              <span className="text-sm font-medium text-fg truncate">{world.title}</span>
            </div>
          </button>
          {WORLD_ITEMS.map((item) => (
            <NavItem key={item.screen} {...item} active={screen === item.screen} onClick={() => go(item.screen)} />
          ))}
        </div>
      )}

      <div className="flex flex-col gap-1">
        {APP_ITEMS.map((item) => (
          <NavItem key={item.screen} {...item} active={screen === item.screen} onClick={() => go(item.screen)} />
        ))}
      </div>

      <div className="mt-auto flex flex-col gap-2">
        {syncError && (
          <button
            type="button"
            title={syncError}
            onClick={() => go('profile')}
            className="ui-control flex items-center gap-2 w-full px-3 py-2 rounded-md border border-danger bg-danger-soft text-danger text-xs text-left cursor-pointer"
          >
            <AlertIcon size={16} /> Sync failed. Open Profile.
          </button>
        )}
        {!hasModel && (
          <button
            type="button"
            onClick={() => go('settings')}
            className="ui-control flex items-center gap-2 w-full px-3 py-2 rounded-md border border-warn bg-warn-soft text-warn text-xs text-left cursor-pointer"
          >
            <AlertIcon size={16} /> Add a writing model to start
          </button>
        )}
      </div>
    </nav>
  );
}

const TABS: Array<{ label: string; short?: string; screen: Screen; icon: ReactNode; needsWorld?: boolean }> = [
  { label: 'Worlds', screen: 'library', icon: <ShelfIcon size={20} /> },
  { label: 'Story', screen: 'story', icon: <BookIcon size={20} />, needsWorld: true },
  { label: 'Characters', short: 'Cast', screen: 'cast', icon: <PeopleIcon size={20} />, needsWorld: true },
  { label: 'Places', screen: 'locations', icon: <PlaceIcon size={20} />, needsWorld: true },
  { label: 'Settings', screen: 'settings', icon: <SettingsIcon size={20} /> },
  { label: 'Profile', screen: 'profile', icon: <PersonIcon size={20} /> }
];

export function TabBar() {
  const screen = useApp((s) => s.screen);
  const go = useApp((s) => s.go);
  const currentWorldId = useApp((s) => s.currentWorldId);
  const { width } = useViewport();
  // Under 360px six labels do not fit: the long one gets its short name, the full one stays its label.
  const tight = width < TAB_LABEL_MIN;
  return (
    <nav aria-label="Main" className="tabbar">
      {TABS.map((tab) => {
        const blocked = !!tab.needsWorld && !currentWorldId;
        const active = screen === tab.screen;
        return (
          <span key={tab.screen} className="tabbar-slot" title={blocked ? OPEN_WORLD_FIRST : undefined}>
            <button
              type="button"
              className={active ? 'active' : ''}
              disabled={blocked}
              aria-current={active ? 'page' : undefined}
              aria-label={blocked ? `${tab.label}. ${OPEN_WORLD_FIRST}` : tab.label}
              onClick={() => { if (!blocked) go(tab.screen); }}
            >
              {tab.icon}
              <span>{tight && tab.short ? tab.short : tab.label}</span>
            </button>
          </span>
        );
      })}
    </nav>
  );
}
