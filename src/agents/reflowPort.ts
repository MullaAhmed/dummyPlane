/**
 * The spawn tree's layout for whoever cannot import it (./spawnTree.ts brings Excalidraw's runtime with it): a terminal
 * that expands or shrinks (@/nodes/terminal/minimize) has it laid out around it. Filled as those modules load, with the
 * canvas.
 */
type Reflow = (workspaceId: string, nodeId: string) => boolean;

let reflow: Reflow | null = null;
let soon: Reflow | null = null;

export const setReflow = (next: Reflow | null) => void (reflow = next);
/** The layout of the tree of a node, now: null until its module is loaded. */
export const reflowNow = (): Reflow | null => reflow;

export const setReflowSoon = (next: Reflow | null) => void (soon = next);
/**
 * Hands the layout around a node that shrank on its own (its agent reported) to the watch that folds the finished ones
 * (./foldWatch.ts): one move of the group, once nothing the user is at is in its way. False when it is none of its.
 */
export const reflowSoon = (workspaceId: string, nodeId: string): boolean => soon?.(workspaceId, nodeId) ?? false;
