import type { SVGProps } from 'react';

/**
 * The app's icons: one stroke weight, one grid, currentColor. They replace the glyphs
 * (×, ✓, ✦, ●) that stood in for icons. Decorative by default; give a label where an icon
 * is the only thing a control shows (IconButton does).
 */
type IconProps = Omit<SVGProps<SVGSVGElement>, 'children'> & { size?: number };

function Icon({ size = 18, children, ...rest }: IconProps & { children: React.ReactNode }) {
  return (
    <svg
      width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false"
      {...rest}
    >
      {children}
    </svg>
  );
}

export const CloseIcon = (p: IconProps) => <Icon {...p}><path d="M6 6l12 12M18 6L6 18" /></Icon>;
export const CheckIcon = (p: IconProps) => <Icon {...p}><path d="M5 12.5l4.5 4.5L19 7.5" /></Icon>;
export const PlusIcon = (p: IconProps) => <Icon {...p}><path d="M12 5v14M5 12h14" /></Icon>;
export const MoreIcon = (p: IconProps) => (
  <Icon {...p}><circle cx="5" cy="12" r="1.2" /><circle cx="12" cy="12" r="1.2" /><circle cx="19" cy="12" r="1.2" /></Icon>
);
export const ChevronDownIcon = (p: IconProps) => <Icon {...p}><path d="M6 9l6 6 6-6" /></Icon>;
export const ChevronRightIcon = (p: IconProps) => <Icon {...p}><path d="M9 6l6 6-6 6" /></Icon>;
export const ChevronLeftIcon = (p: IconProps) => <Icon {...p}><path d="M15 6l-6 6 6 6" /></Icon>;
export const ArrowLeftIcon = (p: IconProps) => <Icon {...p}><path d="M19 12H5M11 6l-6 6 6 6" /></Icon>;
export const SendIcon = (p: IconProps) => <Icon {...p}><path d="M5 12h13M13 6l6 6-6 6" /></Icon>;
export const PlayIcon = (p: IconProps) => <Icon {...p}><path d="M8 5.5v13L18.5 12z" /></Icon>;
export const PauseIcon = (p: IconProps) => <Icon {...p}><path d="M9 6v12M15 6v12" /></Icon>;
export const UndoIcon = (p: IconProps) => <Icon {...p}><path d="M9 14L4 9l5-5" /><path d="M4 9h10a6 6 0 010 12h-3" /></Icon>;
export const TrashIcon = (p: IconProps) => (
  <Icon {...p}><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" /></Icon>
);
export const PencilIcon = (p: IconProps) => <Icon {...p}><path d="M4 20h4L19 9l-4-4L4 16v4z" /><path d="M13.5 6.5l4 4" /></Icon>;
/** For actions the AI takes. A soft star, not a sparkle cliché. */
export const DraftIcon = (p: IconProps) => <Icon {...p}><path d="M12 4l1.8 5.2L19 11l-5.2 1.8L12 18l-1.8-5.2L5 11l5.2-1.8z" /></Icon>;
export const BookIcon = (p: IconProps) => (
  <Icon {...p}><path d="M5 4h10a3 3 0 013 3v13H8a3 3 0 01-3-3V4z" /><path d="M5 17a3 3 0 013-3h10" /></Icon>
);
export const MessageIcon = (p: IconProps) => (
  <Icon {...p}><rect x="6" y="2.5" width="12" height="19" rx="2.5" /><path d="M10.5 5h3M11 18.5h2" /></Icon>
);
export const JournalIcon = (p: IconProps) => (
  <Icon {...p}><path d="M6 3h11a1 1 0 011 1v16a1 1 0 01-1 1H6z" /><path d="M9 3v18M12 8h3M12 12h3" /></Icon>
);
export const PeopleIcon = (p: IconProps) => (
  <Icon {...p}><circle cx="9" cy="8" r="3" /><path d="M3.5 19a5.5 5.5 0 0111 0" /><path d="M16 5.5a3 3 0 010 5M18 14.5a5 5 0 013 4.5" /></Icon>
);
export const PlaceIcon = (p: IconProps) => (
  <Icon {...p}><path d="M12 21s-6-5.6-6-11a6 6 0 0112 0c0 5.4-6 11-6 11z" /><circle cx="12" cy="10" r="2.2" /></Icon>
);
export const MapIcon = (p: IconProps) => (
  <Icon {...p}><path d="M3.5 6.5L9 4l6 2.5L20.5 4v13.5L15 20l-6-2.5L3.5 20z" /><path d="M9 4v13.5M15 6.5V20" /></Icon>
);
export const SettingsIcon = (p: IconProps) => (
  <Icon {...p}><circle cx="12" cy="12" r="3" /><path d="M12 3v2.5M12 18.5V21M3 12h2.5M18.5 12H21M5.6 5.6l1.8 1.8M16.6 16.6l1.8 1.8M5.6 18.4l1.8-1.8M16.6 7.4l1.8-1.8" /></Icon>
);
export const PersonIcon = (p: IconProps) => <Icon {...p}><circle cx="12" cy="8" r="3.5" /><path d="M5 20a7 7 0 0114 0" /></Icon>;
export const ShelfIcon = (p: IconProps) => (
  <Icon {...p}><path d="M5 4v15M9 4v15M14 5l3.5 14M3 20h18" /></Icon>
);
export const ImageIcon = (p: IconProps) => (
  <Icon {...p}><rect x="3.5" y="5" width="17" height="14" rx="2" /><circle cx="9" cy="10" r="1.6" /><path d="M20.5 16l-5-5-8 8" /></Icon>
);
export const AlertIcon = (p: IconProps) => <Icon {...p}><path d="M12 4l9 16H3z" /><path d="M12 10v4M12 17v.5" /></Icon>;
