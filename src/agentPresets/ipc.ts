import { getSetting, keepSettingAside, setSetting } from "@/ipc/db";
import { call } from "@/ipc/invoke";
import { presetsKey, readPresetMissing, readProjectPresets, type AgentPreset, type CarriedMcpServer, type PresetMissing, type ProjectPresets } from "./types";

/**
 * What a Claude launch takes of a preset, in the spawn spec (`ClaudeLaunch.preset`, Rust's `presets::PresetLaunch`):
 * the fixed sets, the servers it carries and its instructions. Its model, effort and permission go in the launch's
 * own fields, under the terminal's (`effectiveLaunch`).
 */
export interface PresetLaunch {
  /** The preset's id: names the temporary folder its carried servers' `{tmp}` stands for. */
  id: string;
  skills: string[];
  plugins: string[];
  mcpServers: string[];
  subagents: string[];
  carriedMcpServers: CarriedMcpServer[];
  instructions: string;
}

export const presetLaunchOf = (preset: AgentPreset): PresetLaunch => ({
  id: preset.id,
  skills: preset.skills,
  plugins: preset.plugins,
  mcpServers: preset.mcpServers,
  subagents: preset.subagents,
  carriedMcpServers: preset.carriedMcpServers,
  instructions: preset.instructions,
});

/**
 * A project's presets as saved. What the read left out is kept aside first (`keepSettingAside`), as the command
 * history does: the next save would lose it otherwise.
 */
export async function readSavedPresets(projectId: string): Promise<ProjectPresets> {
  const raw = await getSetting<unknown>(presetsKey(projectId));
  const { value, leftOut } = readProjectPresets(raw);
  if (leftOut !== "none") await keepSettingAside(presetsKey(projectId), leftOut === "some");
  return value;
}

export const savePresets = (projectId: string, value: ProjectPresets): Promise<void> => setSetting(presetsKey(projectId), value);

/**
 * What a launch of this preset in `cwd`, with this profile folder (none: the default account), would go without:
 * the same reckoning as the launch itself (Rust's `presets::for_claude`), read from the folder now.
 */
export const presetMissing = (cwd: string, configDir: string | undefined, preset: PresetLaunch): Promise<PresetMissing[]> =>
  call<unknown>("agent_preset_missing", { cwd, configDir: configDir ?? null, preset }).then((raw) => readPresetMissing(raw) ?? []);
