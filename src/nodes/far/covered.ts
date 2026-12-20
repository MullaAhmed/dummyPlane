/**
 * Whether `root`'s node shows its card from afar (./FarCard.tsx): nothing of what is under it is in sight, so a wheel
 * over it is the canvas's, and never scrolls a terminal or a chat unseen.
 */
export const coveredByCard = (root: Element): boolean => root.closest("[data-node-id]")?.querySelector(":scope > [data-far-card]") != null;
