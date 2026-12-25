/**
 * The lanes' frame, the plan's and the running mission's alike, as Settings > Fleet types draws a type's (fleetTypes/WorkflowTab):
 * a hairline box, a lane a row, its name first, a hairline between two lanes.
 */
export const LANES_BOX = "@container/lanes rounded-lg border border-dp-line";

/** A lane: its name and what is true of it whole on the left, its agents and its tasks on the right; one over the other in a narrow node. */
export const LANE = "grid grid-cols-[9.5rem_minmax(0,1fr)] gap-x-3 gap-y-1.5 border-b border-dp-line px-3 py-2 last:border-b-0 @max-sm/lanes:grid-cols-1";

/** A lane's name: the row's strongest word, on two lines at most, whole in its native title. */
export const LANE_NAME = "line-clamp-2 text-(length:--text-ui) leading-4 font-medium break-words text-dp-text";
