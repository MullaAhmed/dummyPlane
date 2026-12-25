/** The bundle's code with the active embeddable outlined 1px wide; throws when the pattern is not there exactly once. */
export function thinActiveSelection(code: string, id: string): string;

/** The zoom up to which a node may be its card from afar: its box is Excalidraw's own there. */
export const FAR: number;

/** The module's code with a selected node framed once, and how many of each place it rewrote. */
export function frameNodeOnce(code: string): { code: string; found: Record<string, number> };

/** The rewrites as a Vite (and rolldown) plugin; its build fails unless each place was found exactly once. */
export interface ThinSelectionPlugin {
  name: string;
  buildStart(): void;
  transform(code: string, id: string): { code: string; map: null } | null;
  buildEnd(error?: Error): void;
}

/** The rewrites as a plugin, for Vite's build and for its dependency pre-bundling in dev. */
export function excalidrawThinSelection(): ThinSelectionPlugin;
