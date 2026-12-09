/**
 * Whether the app draws, checks and teaches OpenUI with the kit (cards D1a and
 * D1b of the output-nodes plan). D1b made it true, in one commit with the texts
 * that teach agents the kit's components. Every surface reads it; tests set it
 * false (`vi.mock`) to reach the old library, which stays until card E1.
 */
export const KIT_LIVE = true;
