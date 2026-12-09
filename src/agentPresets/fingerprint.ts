import { hasPresets } from "@/agents/capabilities";
import type { TerminalPayload } from "@/nodes/types";
import type { SubagentExtras } from "@/ipc/subagentExtras";
import type { Permission } from "@/ipc/pty";
import type { EffortLevel } from "@/mission/router";
import { agentPresetsStore, findLoadedPreset } from "./store";
import type { AgentPreset } from "./types";

/**
 * Whether a terminal launches from its preset: an agent's, of a CLI that takes presets (the capability table). A
 * fleet's session and a mission's Manager keep their own role setups (`role`), and so does a Shell or a CLI with no
 * presets, whatever `presetId` says. Whether the preset is of the terminal's own CLI is told once it is read
 * (`presetOfAgent`).
 */
export const presetApplies = (payload: TerminalPayload): boolean => hasPresets(payload.agent) && !payload.role && Boolean(payload.presetId);

/** A preset runs on one CLI: it applies to a terminal of that CLI alone (a terminal that changed CLI keeps no preset). */
export const presetOfAgent = (preset: AgentPreset, payload: Pick<TerminalPayload, "agent">): boolean => preset.agent === payload.agent;

/** 32-bit FNV-1a, in hex: short enough to keep in every terminal's `launched`. */
function fnv1a(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

const sorted = (names: readonly string[]) => [...names].sort();

/** What of a preset a launch reads, the same whatever the order of its names: not its name, which changes no launch. */
export function presetFingerprint(preset: AgentPreset): string {
  return fnv1a(
    JSON.stringify([
      preset.agent,
      preset.model,
      preset.effort,
      preset.permission,
      sorted(preset.skills),
      sorted(preset.plugins),
      sorted(preset.mcpServers),
      sorted(preset.subagents),
      [...preset.carriedMcpServers]
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((s) => [s.name, s.command, s.args, Object.entries(s.env).sort(([a], [b]) => a.localeCompare(b))]),
      preset.instructions,
    ]),
  );
}

/** The mark of a preset not read yet: no restart is offered on it (`samePresetKey`). */
const UNKNOWN = "?";

/**
 * The launch setting a terminal's preset adds (`LaunchSettings.preset`): undefined without one; `<id>:<fingerprint>`
 * for a preset read; `<id>:deleted` for one deleted since; `<id>:?` while its project's presets are not read.
 */
export function presetLaunchKey(payload: TerminalPayload): string | undefined {
  if (!presetApplies(payload) || !payload.presetId) return undefined;
  const id = payload.presetId;
  const preset = findLoadedPreset(id);
  if (preset) return presetOfAgent(preset, payload) ? `${id}:${presetFingerprint(preset)}` : undefined;
  return agentPresetsStore.getState().deleted[id] ? `${id}:deleted` : `${id}:${UNKNOWN}`;
}

/** Whether two launches have the same preset; one not read yet is taken for the same, so that no restart is offered on a guess. */
export function samePresetKey(a: string | undefined, b: string | undefined): boolean {
  if (a?.endsWith(`:${UNKNOWN}`) || b?.endsWith(`:${UNKNOWN}`)) return a?.split(":")[0] === b?.split(":")[0];
  return (a ?? "") === (b ?? "");
}

/** The model, effort and permission a launch takes: the terminal's own (its edit panel) over its preset's. */
export interface EffectiveLaunch {
  model?: string;
  effort?: EffortLevel;
  permission?: Permission;
}

export function effectiveLaunch(payload: TerminalPayload, preset: AgentPreset | undefined): EffectiveLaunch {
  const launch: EffectiveLaunch = {};
  const model = payload.model ?? preset?.model ?? undefined;
  const effort = payload.effort ?? preset?.effort ?? undefined;
  const permission = payload.permission ?? preset?.permission ?? undefined;
  if (model) launch.model = model;
  if (effort) launch.effort = effort;
  if (permission) launch.permission = permission;
  return launch;
}

/**
 * A preset's skills, MCP servers and plugins as the edit panel reads a spawner's pick (`baseOn`, `isOn`, `canSwitch`
 * in `@/ipc/claudeExtensions`): what is on before the terminal's own switches. Subagents are not a pick kind: an
 * installed subagent is on under the preset when `preset.subagents` names it.
 */
export const presetAsExtras = (preset: AgentPreset): SubagentExtras => ({ skills: preset.skills, mcpServers: preset.mcpServers, plugins: preset.plugins });
