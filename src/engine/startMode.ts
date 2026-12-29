/**
 * How far a new chat goes without asking: Auto, as every chat the person starts (`./launchChat.ts` `asChat`), unless their
 * project's Default preset is stricter, which then holds for a chat started from the Chat view too. The page shows the same
 * from the start (`@/chat/client/starts`), so that what is picked there is what runs.
 */
import { agentPresetsStore } from "@/agentPresets/store";
import { newTerminalPayload } from "@/nodes/terminal/launch";
import type { ChatMode } from "@/nodes/types";
import { MODE_OF_PERMISSION, startedChat } from "./launchChat";

/** The most a new chat of project `projectId` starts in. Presets that cannot be read might be stricter: it asks. */
export async function startCeiling(projectId: string | null): Promise<ChatMode> {
  if (!projectId) return "asks";
  const { presets, defaultId } = await agentPresetsStore.getState().load(projectId);
  if (agentPresetsStore.getState().status[projectId] !== "ready") return "asks";
  const preset = defaultId ? presets.find(({ id, agent }) => id === defaultId && agent === "claude") : undefined;
  return preset?.permission ? MODE_OF_PERMISSION[preset.permission] : "auto";
}

/** The model and effort a new chat in folder `cwd` of project `projectId` starts on, when nobody picks one: the start's own answer. */
export async function startOf(projectId: string | null, cwd: string): Promise<{ model: string; effort?: string }> {
  const { model, effort } = (await startedChat(newTerminalPayload({ agent: "claude", cwd, shell: "default", title: "", command: "" }), projectId)).engine!;
  return { model, ...(effort ? { effort } : {}) };
}
