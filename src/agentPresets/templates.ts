import type { agentPresetsMessages } from "./messages";
import { bugTriager } from "./templates/bugTriager";
import { captureEngineer } from "./templates/captureEngineer";
import { cardWriter } from "./templates/cardWriter";
import { DESIGN_AUDITORS } from "./templates/designAuditors";
import { docsChecker } from "./templates/docsChecker";
import { docsFixer } from "./templates/docsFixer";
import { findingsSummariser } from "./templates/findingsSummariser";
import { fixer } from "./templates/fixer";
import { fixVerifier } from "./templates/fixVerifier";
import { FRONTEND_REVIEWER_ID, frontendReviewerTemplate } from "./templates/frontendReviewer";
import { harnessEngineer } from "./templates/harnessEngineer";
import { REVIEWERS } from "./templates/reviewers";
import { skillScout } from "./templates/skillScout";
import { threatModeller } from "./templates/threatModeller";
import { uxAuditor } from "./templates/uxAuditor";
import type { AgentPreset, AgentPresetInput } from "./types";

/**
 * Ready-made agent presets (docs/design/agent-presets.md): what the New preset dialog of Settings, Agent presets offers.
 * A template is never created by itself: picking one shows what it sets up and what this PC lacks of it, then adds
 * it to the repo as an ordinary preset, the user's to edit (under a free name when its own is taken).
 *
 * To add a template, add one entry: a stable `id`, the line saying what it is for, read from the messages (its text in
 * `agentPresetsMessages.templateLines`, src/agentPresets/messages.ts, like the Settings sections' labels), and the preset
 * itself (an `AgentPresetInput`: its name, and any field of a preset; what it leaves out is an empty preset's, nothing on):
 *
 *   { id: "frontend-reviewer", description: (t) => t.templateLines.frontendReviewer, preset: { name: "Frontend reviewer", … } }
 *
 * After the Frontend reviewer come the presets the fleet type templates' roles run on (src/fleetTypes/templates), one
 * per distinct kit, in the order of the types that first use them; a fleet type names them by `id`.
 */
export interface AgentPresetTemplate {
  readonly id: string;
  /** One line, in the templates' menu and over what it sets up: its text in the messages. */
  readonly description: (t: typeof agentPresetsMessages) => string;
  readonly preset: AgentPresetInput;
}

export const AGENT_PRESET_TEMPLATES: readonly AgentPresetTemplate[] = [
  { id: FRONTEND_REVIEWER_ID, description: (t) => t.templateLines.frontendReviewer, preset: frontendReviewerTemplate },
  // Design audit.
  harnessEngineer,
  skillScout,
  captureEngineer,
  ...DESIGN_AUDITORS,
  uxAuditor,
  findingsSummariser,
  cardWriter,
  // Bug sweep.
  bugTriager,
  fixer,
  fixVerifier,
  // Code review; its security lens is the Security sweep's surface reviewer too.
  ...REVIEWERS,
  // Security sweep.
  threatModeller,
  // Docs drift.
  docsChecker,
  docsFixer,
];

/** The presets a fleet type's roles run on: every template of the registry but the frontend reviewer, which stands alone. */
export const FLEET_ROLE_TEMPLATE_IDS: ReadonlySet<string> = new Set(AGENT_PRESET_TEMPLATES.filter((template) => template.id !== FRONTEND_REVIEWER_ID).map((template) => template.id));
/** A template as a preset, to read what it sets up and what a launch of it would go without: never stored as it is. */
export function templatePreset(template: AgentPresetTemplate): AgentPreset {
  return {
    agent: "claude",
    model: null,
    effort: null,
    permission: null,
    skills: [],
    plugins: [],
    mcpServers: [],
    subagents: [],
    carriedMcpServers: [],
    instructions: "",
    ...template.preset,
    id: `template:${template.id}`,
  };
}
