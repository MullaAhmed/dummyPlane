import { agentPresetsStore } from "@/agentPresets/store";
import { presetsKey, type AgentPreset, type ProjectPresets } from "@/agentPresets/types";
import type { IpcAnswers } from "../mocks/ipc";
import { PROJECT_ID } from "./names";

/** A preset with nothing on: the router decides, the CLI as the user set it up. */
export function preset(id: string, name: string, patch: Partial<AgentPreset> = {}): AgentPreset {
  return { id, name, agent: "claude", model: null, effort: null, permission: null, skills: [], plugins: [], mcpServers: [], subagents: [], carriedMcpServers: [], instructions: "", ...patch };
}

/** Four presets: the Default, the sub-agents' default, a reviewer, a Codex checker. */
export function examplePresets(): ProjectPresets {
  return {
    presets: [
      preset("a1", "Default", { model: "opus", effort: "high", permission: "edits", skills: ["code-review", "example-index"], mcpServers: ["docs-search"], instructions: "Work in small commits. Say plainly when a step was skipped." }),
      preset("a2", "Sub-agents default", { model: "haiku", effort: "low", skills: ["code-review"] }),
      preset("a3", "Design reviewer", { description: "Reviews a UI change against the design rules", skills: ["design-review", "ux-audit"], plugins: ["design-kit@example-plugins"] }),
      preset("a4", "Docs checker", { agent: "codex", model: "gpt-6-sol", effort: "high", instructions: "Check every doc page against the code. Report drift with the file and line." }),
    ],
    defaultId: "a1",
    subagentDefaultId: "a2",
  };
}

/** A project's presets, read: the store holds them ready, and the setting the store reads them from says the same. */
export function seedPresets(presets: ProjectPresets, projectId = PROJECT_ID): { settings: Record<string, unknown>; ipc: IpcAnswers } {
  agentPresetsStore.setState((s) => ({ byProject: { ...s.byProject, [projectId]: presets }, status: { ...s.status, [projectId]: "ready" }, version: s.version + 1 }));
  return { settings: { [presetsKey(projectId)]: presets }, ipc: {} };
}
