/**
 * Agent presets (docs/design/agent-presets.md): the model, its storage per project, and how a terminal launches
 * from one. The page and the panel (card 3) and spawn_agent's `preset` (card 4) build on these names.
 */
export {
  PRESET_AGENTS,
  RESERVED_SERVER_NAMES,
  EMPTY_PROJECT_PRESETS,
  isReservedServerName,
  presetPurpose,
  presetsKey,
  readAgentPreset,
  readCarriedServer,
  readProjectPresets,
  readPresetMissing,
  type AgentPreset,
  type AgentPresetInput,
  type AgentPresetPatch,
  type CarriedMcpServer,
  type PresetAgent,
  type PresetMissing,
  type PresetMissingKind,
  type PresetMissingReason,
  type ProjectPresets,
} from "./types";
export { presetLaunchOf, presetMissing, readSavedPresets, savePresets, type PresetLaunch } from "./ipc";
export { agentPresetsStore, createAgentPresetsStore, findLoadedPreset, PresetError, useAgentPresets, type AgentPresetsState, type PresetErrorCode } from "./store";
export { effectiveLaunch, presetApplies, presetAsExtras, presetFingerprint, presetLaunchKey, presetOfAgent, samePresetKey, type EffectiveLaunch } from "./fingerprint";
export { PRESET_PARTS, presetLacks, presetTakes, type PresetLack, type PresetPart } from "./parts";
export { launchPresetOf, projectOfNode, projectOfWorkspace, withDefaultPreset } from "./launch";
