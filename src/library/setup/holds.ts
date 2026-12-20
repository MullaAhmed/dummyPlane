/**
 * Whether an agent's start holds back what of a project's setup the person has not approved. Until it does, agents load
 * all of it, and "Agents start without them" would tell the opposite: nothing about approval is on screen, not the row,
 * not an item's page, not the question at a start. The build that holds starts back turns this, here alone.
 */
export const STARTS_HOLD_BACK: boolean = false;
