/** Who hears that find is asked for in chat `nodeId` from outside its card (its "⋯" menu, the palette): the card itself. */
const heard = new Map<string, () => void>();

/** Opens find in the card of chat `nodeId`; its words are picked when it is open already. */
export const askFind = (nodeId: string): void => heard.get(nodeId)?.();

export function onFindAsked(nodeId: string, open: () => void): () => void {
  heard.set(nodeId, open);
  return () => {
    if (heard.get(nodeId) === open) heard.delete(nodeId);
  };
}
