/**
 * The buttons already sent, by output and button: a re-render, even a remount, does not offer them again, nor does the same output
 * drawn twice (its node, its tab, and its block in the Chat view, which is told them: `@/chat/client/outputs`): every button of it
 * reads Sent at once. A few hundred outputs at most are kept. Apart from the button that draws them: the app reads it without the kit.
 */
const SENT = new Map<string, Set<string>>();
const MOST = 300;
const listeners = new Set<() => void>();

/** A button of an output: its label and what it does. */
export const sentKey = (label: string, does: string) => `${label}\u0000${does}`;

export const wasSent = (scope: string | undefined, key: string) => (scope ? SENT.get(scope)?.has(key) === true : false);

/** The buttons of output `scope` that were sent. */
export const sentOf = (scope: string): string[] => [...(SENT.get(scope) ?? [])];

export function markSent(scope: string | undefined, ...sent: string[]) {
  if (!scope || sent.every((key) => wasSent(scope, key))) return;
  const keys = SENT.get(scope) ?? new Set<string>();
  for (const key of sent) keys.add(key);
  SENT.delete(scope);
  SENT.set(scope, keys);
  if (SENT.size > MOST) SENT.delete(SENT.keys().next().value as string);
  listeners.forEach((listener) => listener());
}

export const onSent = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
