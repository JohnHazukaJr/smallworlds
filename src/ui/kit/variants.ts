/** Join class names, skipping empty ones. */
export function cx(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(' ');
}

type VariantMap = Record<string, Record<string, string>>;
type Choice<V extends VariantMap> = { [K in keyof V]?: keyof V[K] };

/**
 * A component's classes from its base classes and one choice per variant group.
 * The kit's stand-in for a class-variance library, in a few lines.
 */
export function variants<V extends VariantMap>(base: string, groups: V, defaults: { [K in keyof V]: keyof V[K] }) {
  return (choice: Choice<V> = {}, extra?: string): string => {
    const picked = Object.keys(groups).map((group) => {
      const key = (choice[group as keyof V] ?? defaults[group as keyof V]) as string;
      return groups[group][key];
    });
    return cx(base, ...picked, extra);
  };
}
