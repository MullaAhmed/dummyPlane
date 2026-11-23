import { FRONTEND_REVIEWER_DESCRIPTION, FRONTEND_REVIEWER_ID, frontendReviewerTemplate } from "./templates/frontendReviewer";
import type { AgentPresetInput } from "./types";

/**
 * Ready-made agent presets (docs/design/agent-presets.md): what "New from template" in Settings, Agent presets offers.
 * A template is never created by itself: picking one shows what it sets up and what this PC lacks of it, then adds
 * it to the repo as an ordinary preset, the user's to edit (under a free name when its own is taken).
 *
 * To add a template, add one entry: a stable `id`, a line saying what it is for, and the preset itself (an
 * `AgentPresetInput`: its name, and any field of a preset; what it leaves out is an empty preset's, nothing on).
 */
export interface AgentPresetTemplate {
  readonly id: string;
  /** One line, in the templates' menu and over what it sets up. */
  readonly description: string;
  readonly preset: AgentPresetInput;
}

export const AGENT_PRESET_TEMPLATES: readonly AgentPresetTemplate[] = [
  { id: FRONTEND_REVIEWER_ID, description: FRONTEND_REVIEWER_DESCRIPTION, preset: frontendReviewerTemplate },
];
