/**
 * The colours of the state marks and agent marks the Chat view's page draws (t3/parts.css): the app's own, under the
 * app's names, sent with the theme's colours (`./colours.ts` gives the page its roles; these have no role there).
 */
const MARKS = ["--dp-accent", "--dp-wait-mark", "--dp-ok-mark", "--dp-danger-mark", "--dp-text", "--dp-text-2", "--dp-text-3"] as const;

export function markColours(token: (name: string) => string): Record<string, string> {
  return Object.fromEntries(MARKS.flatMap((name) => (token(name) ? [[name, token(name)]] : [])));
}
