/*
 * A panel a button opened (the Agents dropdown, a node's Edit panel) comes and goes as a popover does, under Radix's
 * `Presence`, which keeps it in the tree until its exit ends: `data-state` says which. Only a pointer's press is
 * answered with motion: the keyboard, a command or a new selection opens and closes it at once (`data-instant`,
 * index.css), and so does reduced motion.
 */

import { recentPress } from "./nearPress";

export const PANEL_MOTION =
  "transition-none duration-(--dp-dur) ease-(--dp-ease-out) data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95 data-closed:duration-(--dp-dur-fast) data-closed:pointer-events-none motion-reduce:data-open:animate-none motion-reduce:data-closed:animate-none";

/** Whether what changes now was not asked for by the pointer: it then shows or leaves at once. */
export const unpointed = () => !recentPress()?.point;
