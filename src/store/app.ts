import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { normalizeScrollBackdrop, type ScrollBackdrop } from '../ui/scrollBackdrop';

export type Screen = 'library' | 'story' | 'cast' | 'locations' | 'profile' | 'settings' | 'onboard';
export type MoodId = 'ember' | 'ash' | 'frost' | 'rot' | 'dusk' | 'bloom' | 'storm' | 'brine';
export type BackdropId = 'scene' | 'moment' | 'character' | 'none';
/** How spoken turns sit on the page: running prose, or a staged cast list. */
export type DialogueStyle = 'prose' | 'staged';
export type { ScrollBackdrop };

/** How the story page renders on this device. */
export interface DisplayPrefs {
  /** prose = novel page with inline attribution; staged = avatar + name plate per line */
  dialogueStyle: DialogueStyle;
  /** portrait plate height in the story scroll, in px */
  avatarSize: number;
  /** prose font size in px */
  textSize: number;
  /** 0–80 — darkness of the air behind the story text */
  textScrim: number;
  /** 0–90 — dim wash laid over the scroll background photo */
  imageDim: number;
  /** 0–20 px blur on a scene image */
  imageBlur: number;
  /**
   * What sits behind the scroll, under the dim wash.
   * Auto: scene photo you or the AI set, else place photo, else climate.
   */
  scrollBackdrop: ScrollBackdrop;
  /** When true, generating a scene photo switches the scroll to Auto so it shows. */
  aiSetsScrollBg: boolean;
  /** Light, dark, or follow the device (the default). */
  appearance: Appearance;
}

export type Appearance = 'system' | 'light' | 'dark';

export const AVATAR_MIN = 56;
export const AVATAR_MAX = 144;
export const AVATAR_STEP = 8;
export const DEFAULT_AVATAR_PX = 80;

const LEGACY_AVATAR_PX: Record<string, number> = { S: 56, M: 80, L: 104 };

/** Map a saved portrait size onto the slider. Legacy S/M/L stay at their old heights. */
export function normalizeAvatarSize(raw: unknown): number {
  if (typeof raw === 'string' && Object.prototype.hasOwnProperty.call(LEGACY_AVATAR_PX, raw)) {
    return LEGACY_AVATAR_PX[raw];
  }
  const n = typeof raw === 'number' ? raw : typeof raw === 'string' ? Number(raw) : NaN;
  if (!Number.isFinite(n)) return DEFAULT_AVATAR_PX;
  const clamped = Math.min(AVATAR_MAX, Math.max(AVATAR_MIN, n));
  const steps = Math.round((clamped - AVATAR_MIN) / AVATAR_STEP);
  return AVATAR_MIN + steps * AVATAR_STEP;
}

export const DEFAULT_DISPLAY: DisplayPrefs = {
  dialogueStyle: 'prose',
  avatarSize: DEFAULT_AVATAR_PX,
  textSize: 20,
  // Enough air for type to read, light enough that the place still shows through glass.
  textScrim: 22,
  imageDim: 22,
  imageBlur: 0,
  scrollBackdrop: 'auto',
  aiSetsScrollBg: true,
  appearance: 'system'
};

/** Plate height for every speaker. The chosen size is the height on every screen. */
export function storyAvatarHeight(size: unknown): number {
  return normalizeAvatarSize(size);
}

/**
 * Write = full chrome + composer; Read = distraction-free; Stage = the people present
 * standing in the place, the latest reply in a box below; Play = you stand in the place with
 * them (beta). Director is always an overlay.
 */
export type StoryLayout = 'write' | 'read' | 'stage' | 'play';

/** Map legacy persisted layout ids onto the ones there are. Missing → Read (the scene is the default). */
export function normalizeStoryLayout(raw: unknown): StoryLayout {
  if (raw === 'write') return 'write';
  if (raw === 'stage') return 'stage';
  if (raw === 'play') return 'play';
  return 'read';
}

/** The layout on screen. Play shows only while its switch is on; the Stage stands in for it. */
export function shownLayout(layout: StoryLayout, playOn: boolean): StoryLayout {
  return layout === 'play' && !playOn ? 'stage' : layout;
}

/** Map a location plate hue to the closest story mood (8 climates). */
export function moodFromHue(hue: number): MoodId {
  const h = ((hue % 360) + 360) % 360;
  if (h < 30 || h >= 345) return 'ember';
  if (h < 70) return 'bloom';
  if (h < 115) return 'rot';
  if (h < 160) return 'brine';
  if (h < 200) return 'frost';
  if (h < 245) return 'storm';
  if (h < 295) return 'ash';
  return 'dusk';
}

interface AppStore {
  screen: Screen;
  currentWorldId: string | null;
  layout: StoryLayout;
  mood: MoodId;
  backdrop: BackdropId;
  display: DisplayPrefs;
  /** The unfinished world open on the creation screen (not persisted: it reopens from the shelf). */
  creatingWorldId: string | null;
  /** One-shot: Cast selects this id when the screen opens (not persisted). */
  pendingCharacterId: string | null;
  /** One-shot: Locations selects this id when the screen opens (not persisted). */
  pendingLocationId: string | null;
  go: (screen: Screen) => void;
  /** Open Cast, optionally focusing a character sheet. */
  goCast: (characterId?: string | null) => void;
  /** Open Locations, optionally focusing a place sheet. */
  goLocations: (locationId?: string | null) => void;
  clearPendingCharacter: () => void;
  clearPendingLocation: () => void;
  openWorld: (worldId: string) => void;
  /** Reopen a world that is still being made, where its author left off. */
  resumeCreation: (worldId: string) => void;
  /** Drop the open-world pointer (deleted, discarded, or missing on disk). */
  closeWorld: () => void;
  /** Clear only if this id is the one currently open. */
  closeWorldIf: (worldId: string) => void;
  setLayout: (l: StoryLayout) => void;
  setMood: (m: MoodId) => void;
  setBackdrop: (b: BackdropId) => void;
  setDisplay: (p: Partial<DisplayPrefs>) => void;
}

export const useApp = create<AppStore>()(
  persist(
    (set) => ({
      screen: 'library',
      currentWorldId: null,
      layout: 'read',
      mood: 'ember',
      backdrop: 'scene',
      display: DEFAULT_DISPLAY,
      creatingWorldId: null,
      pendingCharacterId: null,
      pendingLocationId: null,
      go: (screen) => set(screen === 'onboard'
        ? { screen, currentWorldId: null, creatingWorldId: null }
        : { screen }),
      goCast: (characterId) => set({
        screen: 'cast',
        pendingCharacterId: characterId ?? null
      }),
      goLocations: (locationId) => set({
        screen: 'locations',
        pendingLocationId: locationId ?? null
      }),
      clearPendingCharacter: () => set({ pendingCharacterId: null }),
      clearPendingLocation: () => set({ pendingLocationId: null }),
      openWorld: (currentWorldId) => set({ currentWorldId, screen: 'story' }),
      resumeCreation: (creatingWorldId) => set({ creatingWorldId, currentWorldId: null, screen: 'onboard' }),
      closeWorld: () => set({ currentWorldId: null }),
      closeWorldIf: (worldId) => set((s) => (
        s.currentWorldId === worldId ? { currentWorldId: null } : s
      )),
      setLayout: (layout) => set({ layout: normalizeStoryLayout(layout) }),
      setMood: (mood) => set({ mood }),
      setBackdrop: (backdrop) => set({ backdrop }),
      setDisplay: (p) => set((s) => ({
        display: {
          ...s.display,
          ...p,
          avatarSize: p.avatarSize === undefined
            ? s.display.avatarSize
            : normalizeAvatarSize(p.avatarSize)
        }
      }))
    }),
    {
      name: 'small-worlds-app',
      partialize: (s) => ({
        currentWorldId: s.currentWorldId, layout: s.layout, mood: s.mood, backdrop: s.backdrop, display: s.display
      }) as Partial<AppStore>,
      merge: (persisted, current) => {
        const p = (persisted ?? {}) as Partial<AppStore>;
        const saved = p.display as (Partial<DisplayPrefs> & { avatarSize?: unknown }) | undefined;
        return {
          ...current,
          ...p,
          layout: normalizeStoryLayout(p.layout),
          display: {
            ...DEFAULT_DISPLAY,
            ...(saved ?? {}),
            avatarSize: normalizeAvatarSize(saved?.avatarSize ?? DEFAULT_DISPLAY.avatarSize),
            scrollBackdrop: normalizeScrollBackdrop(saved?.scrollBackdrop)
          },
          // Never restore one-shot focus from disk.
          pendingCharacterId: null,
          pendingLocationId: null
        };
      }
    }
  )
);
