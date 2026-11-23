import { openSettings } from "@/settings/settingsStore";

/*
 * The right rail's Presets pop-up (`PresetsPanel.tsx`) opens beside its button and holds no lane, so it has no state of
 * the shell's to keep: its open flag is its own, it folds nothing and nothing folds it. A click or the keyboard going
 * elsewhere closes it, as it does the Notifications panel.
 */

/** Opens Settings on the Agent presets section, where presets are made and edited. */
export const editPresets = () => openSettings("agent-presets");
