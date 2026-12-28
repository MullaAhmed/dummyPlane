/**
 * How far a new chat goes without asking: Auto, as every chat the person starts (`./launchChat.ts` `asChat`), unless their
 * project's Default preset is stricter, which then holds for a chat started from the Chat view too. The page shows the same
 * from the start (`@/chat/client/starts`), so that what is picked there is what runs.
 */
import { agentPresetsStore } from "@/agentPresets/store";
import type { ChatMode } from "@/nodes/types";
import { MODE_OF_PERMISSION } from "./launchChat";

/** The most a new chat of project `projectId` starts in. Presets that cannot be read might be stricter: it asks. */
export async function startCeiling(projectId: string | null): Promise<ChatMode> {
  if (!projectId) return "asks";
  const { presets, defaultId } = await agentPresetsStore.getState().load(projectId);
  if (agentPresetsStore.getState().status[projectId] !== "ready") return "asks";
  const preset = defaultId ? presets.find(({ id, agent }) => id === defaultId && agent === "claude") : undefined;
  return preset?.permission ? MODE_OF_PERMISSION[preset.permission] : "auto";
}
