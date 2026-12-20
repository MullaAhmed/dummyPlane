/**
 * Whether `root`'s node shows its card from afar (./FarCard.tsx): nothing of what is under it is in sight, so a wheel
 * over it is the canvas's, and never scrolls a terminal or a chat unseen.
 */
export const coveredByCard = (root: Element): boolean => root.closest("[data-node-id]")?.querySelector(":scope > [data-far-card]") != null;

/** The same of the node `id`, read from the screen: for what is outside the node, and must not load its card's store. */
export const isCoveredByCard = (id: string): boolean => document.querySelector(`[data-far-card="${CSS.escape(id)}"]`) !== null;
