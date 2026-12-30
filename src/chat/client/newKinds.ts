/**
 * The kinds of chat behind "New" in the Chat view besides the page's own new chat: those the canvas's ＋ menu has that are
 * chats, under its names. The page lists them in a menu beside its "New" (the SidebarThreadHeader.tsx patch) and the app
 * starts the one picked. A new chat has no thread in the engine before its first message, so its card is where it is
 * written: the view goes to it.
 */
import { agentPresetsStore } from "@/agentPresets/store";
import { launchPresetAt, showCanvas } from "@/agentPresets/launchPreset";
import { agentsMessages } from "@/agents/messages";
import { arriveLaunched } from "@/agents/arrivals";
import { defaultLaunchOptions, launchAgent } from "@/agents/launchAgent";
import { viewportCenter } from "@/agents/placement";
import { canvasMessages } from "@/canvas/messages";
import { canvasStore } from "@/canvas/canvasStore";
import { messages } from "@/i18n";
import { toastError } from "@/lib/errorToast";
import { currentWorkArea } from "@/shell/lane";
import { projectsStore } from "@/store/projects";
import { freshMessages } from "@/worktrees/fresh/messages";
import { askFresh } from "@/worktrees/fresh/freshStore";
import { closeChatView } from "../chatViewStore";

export interface NewKind {
  id: string;
  label: string;
  /** By the page's context menu's names, the ＋ menu's glyph. */
  icon?: string;
  children?: NewKind[];
}

const PRESET = "preset:";

/** The kinds, the open project's presets read first. A preset of another CLI is a terminal's, not a chat's. */
export async function newKinds(): Promise<NewKind[]> {
  const projectId = projectsStore.getState().activeId;
  if (projectId) await agentPresetsStore.getState().load(projectId).catch((error: unknown) => console.warn("the presets could not be read", error));
  const presets = (projectId ? agentPresetsStore.getState().byProject[projectId]?.presets : undefined) ?? [];
  const chats = presets.filter((preset) => preset.agent === "claude");
  return [
    { id: "worktree", label: messages(freshMessages).menu, icon: "folder-git-2" },
    { id: "manager", label: messages(agentsMessages).agentMenu.manager, icon: "users-round" },
    ...(chats.length > 0
      ? [{ id: "presets", label: messages(canvasMessages).presetsMenu.row, icon: "sliders-horizontal", children: chats.map((preset) => ({ id: PRESET + preset.id, label: preset.name })) }]
      : []),
  ];
}

/** A Claude chat with its Manager switch on, where the ＋ menu's "Manager" would start one. */
async function startManager() {
  if (!(await showCanvas())) return;
  const view = canvasStore.getState().view;
  try {
    arriveLaunched(await launchAgent("claude", { ...defaultLaunchOptions(), manager: true }, viewportCenter(view, currentWorkArea())));
  } catch (error) {
    toastError(messages(agentsMessages).launchFailed, { error, next: messages(agentsMessages).launchNext });
  }
}

/** Starts the kind the page picked (`id` of `newKinds`); anything else does nothing. */
export async function startKind(id: unknown) {
  if (id === "worktree") return askFresh();
  if (id === "manager") {
    closeChatView();
    return startManager();
  }
  if (typeof id !== "string" || !id.startsWith(PRESET)) return;
  closeChatView();
  await launchPresetAt(id.slice(PRESET.length));
}
