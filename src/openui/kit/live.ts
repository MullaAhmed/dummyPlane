/**
 * Whether the app draws, checks and teaches OpenUI with the kit (cards D1a and
 * D1b of the output-nodes plan). False until the switch: every surface is
 * written for the kit and reads this, and with it false the app is what it
 * was. D1b sets it to true in one commit, with the texts that teach agents
 * the kit's components.
 *
 * The kit's code is reached only by `import()` behind it, so while it is
 * false the kit is a chunk nothing loads.
 */
export const KIT_LIVE = false;
