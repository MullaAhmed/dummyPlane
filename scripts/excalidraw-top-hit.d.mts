/** The module's code with Excalidraw's hit test asked through `globalThis.dpTopHit`, and how many it found. */
export function askTopHit(code: string): { code: string; found: number };

/** The rewrite as a Vite (and rolldown) plugin; its build fails unless the hit test was found exactly once. */
export interface TopHitPlugin {
  name: string;
  buildStart(): void;
  transform(code: string, id: string): { code: string; map: null } | null;
  buildEnd(error?: Error): void;
}

export function excalidrawTopHit(): TopHitPlugin;
