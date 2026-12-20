/**
 * Whether an agent's start holds back what of a project's setup the person has not approved (src-tauri/src/library/hold.rs).
 * The screens of approval say "Agents start without them", so they show only where that is true: a build whose starts hold
 * nothing back has this false, and then nothing about approval is on screen nor asked at a start.
 */
export const STARTS_HOLD_BACK: boolean = true;
