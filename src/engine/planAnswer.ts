import type { ChatMode } from "@/nodes/types";
import { nodesStore, sessionOf } from "@/store/nodes";
import { messages } from "@/i18n";
import { threadModeOf } from "./chatMode";
import { setChatMode } from "./chatModePicker";
import { sendChat } from "./chatSession";
import { engineMessages } from "./messages";

/** How long the change of mode is waited for: a word to the engine and back, twice. */
const TAKEN_MS = 5_000;

const nextOf = (nodeId: string) => sessionOf(nodesStore.getState().nodes[nodeId])?.engine?.next;

/** The mode picked is the chat's, no longer its next one: the picker's own watcher may be the one that sends it. */
function taken(nodeId: string): Promise<boolean> {
  return new Promise((resolve) => {
    const settle = (done: boolean) => {
      clearTimeout(timer);
      unhear();
      resolve(done);
    };
    const look = () => void (nextOf(nodeId) === undefined && settle(true));
    const timer = setTimeout(() => settle(false), TAKEN_MS);
    const unhear = nodesStore.subscribe(look);
    look();
  });
}

/**
 * The person's yes to the plan a chat proposed. The plan changes nothing by itself: what the chat may do from now on is
 * the mode the person pressed, changed as its picker changes it (`./chatModePicker.ts`). The message goes only once the
 * chat is in that mode: before, the agent would be told to begin and could only plan. `"mode"`: it was not taken yet (a
 * command of the chat still runs, or the engine is out of reach), and nothing was sent.
 */
export async function goAhead(nodeId: string, mode: ChatMode): Promise<"done" | "mode" | "unsent"> {
  if (threadModeOf(nodeId) !== mode || nextOf(nodeId) !== undefined) {
    if (!(await setChatMode(nodeId, mode)) || !(await taken(nodeId))) return "mode";
  }
  return (await sendChat(nodeId, messages(engineMessages).planTaken)) ? "done" : "unsent";
}
