/** The work each agent did since it last changed a board, in ms: `./boardWatch` counts it, a board change clears it. */
export const unwrittenWork = new Map<string, number>();

/** `nodeId` just changed a board, or tried to. */
export const boardWritten = (nodeId: string): void => void unwrittenWork.delete(nodeId);
