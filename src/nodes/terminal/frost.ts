/**
 * Frosted terminals: their one gate.
 *
 * Where it holds, a terminal's body, and a subagent's transcript, which is one, is a translucent tint of the terminal
 * colour at the opacity the user sets (--dp-terminal-opacity) over a blur of what lies behind it (the nodes' own, as
 * index.css says), and xterm paints no ground of its own (`xtermOptionsFor` in ./terminalTheme.ts). The CSS is keyed on the root's
 * data-terminal-frost, which `applyTheme` (src/app/theme.ts) writes from this function, so xterm and the CSS never
 * disagree. Every theme frosts them: a theme is colours only.
 */
import type { ThemeChoice } from "@/app/theme";

export function frostsTerminals(_palette: ThemeChoice): boolean {
  return true;
}

/** The root's attribute index.css keys the frosted bodies on, there exactly while `frostsTerminals` holds. */
export const TERMINAL_FROST_ATTRIBUTE = "data-terminal-frost";
