export interface Selection {
  ids: ReadonlySet<string>;
  anchor: string | null;
}

export const noSelection: Selection = { ids: new Set(), anchor: null };

/** Ctrl+click; the first one takes the open chat along. */
export function toggle(_selection: Selection, _id: string, _openId?: string | null): Selection {
  throw new Error("toggle is not written yet");
}

/** Shift+click. */
export function rangeTo(_selection: Selection, _id: string, _order: readonly string[], _openId?: string | null): Selection {
  throw new Error("rangeTo is not written yet");
}

export function keepListed(_selection: Selection, _order: readonly string[]): Selection {
  throw new Error("keepListed is not written yet");
}

/** The rows a drag over a row's action passes. */
export function sweep(_order: readonly string[], _from: string, _to: string, _canApply: (id: string) => boolean): string[] {
  throw new Error("sweep is not written yet");
}
