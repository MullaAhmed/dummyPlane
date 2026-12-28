/** The module's code with Excalidraw's delete asking `globalThis.dpAskDelete` first, and how many it found. */
export function askDelete(code: string): { code: string; found: number };

/** The rewrite as a Vite (and rolldown) plugin; its build fails unless the action was found exactly once. */
export interface AskDeletePlugin {
  name: string;
  buildStart(): void;
  transform(code: string, id: string): { code: string; map: null } | null;
  buildEnd(error?: Error): void;
}

export function excalidrawAskDelete(): AskDeletePlugin;
