/**
 * Counts the style debt in one source file: inline style objects, literal colors, raw font
 * sizes, and Tailwind arbitrary values. Shared by the ratchet test and the budget script.
 */

/** Where literal colors are the point: palette math and the theme helpers. */
export const COLOR_ALLOWED = ['src/ui/worldLook/', 'src/ui/theme.ts'];
/** The kit may use arbitrary values where a token can't express it. */
export const ARBITRARY_ALLOWED = ['src/ui/kit/'];

/** UI code held to the budget: screens, components, the ui folder, and the app shell. */
export function isBudgeted(path) {
  return /^src\/(screens|components|ui)\/.*\.tsx?$/.test(path) && !/\.test\.tsx?$/.test(path) || path === 'src/App.tsx';
}

export function countStyle(path, text) {
  const allowColors = COLOR_ALLOWED.some((p) => path.startsWith(p));
  const allowArbitrary = ARBITRARY_ALLOWED.some((p) => path.startsWith(p));
  const classStrings = text.match(/className=(?:"[^"]*"|'[^']*'|\{`[^`]*`\})/g) ?? [];
  const arbitrary = classStrings.reduce((n, s) => n + (s.match(/[a-z]-\[[^\]]+\]/g)?.length ?? 0), 0);
  return {
    inline: path.endsWith('.tsx') ? (text.match(/style=\{/g)?.length ?? 0) : 0,
    colors: allowColors ? 0 : (text.match(/#[0-9a-fA-F]{3,8}\b|\brgba?\(|\boklch\(|\bhsla?\(/g)?.length ?? 0),
    // Only literal sizes count: a size from the type scale (var(--text-…)) is the point.
    fontSize: (text.match(/\bfontSize: [^,}\n]+/g) ?? [])
      .filter((m) => /(?<![\w.-])\d+(?:\.\d+)?(?![\w.])/.test(m.replace(/var\(--[\w-]+\)/g, '')))
      .length,
    arbitrary: allowArbitrary ? 0 : arbitrary
  };
}
