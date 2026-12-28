/**
 * How far a chat goes without asking, for the Chat view's client: its picker is the card's (`../ModeChoice.tsx`), by the
 * card's own code (`@/engine/chatModePicker`), and it shows what holds, never a draft of the page's.
 */
import { ceilingOf, modeOfThread, stricter } from "@/engine/chatMode";
import { setChatMode } from "@/engine/chatModePicker";
import { readCardsOf } from "@/engine/cardsAnywhere";
import { chatStore } from "@/engine/chatStore";
import { chatPhase } from "@/engine/reducer";
import { shellStore } from "@/engine/roster";
import { messages } from "@/i18n";
import type { ChatMode, EngineChat } from "@/nodes/types";
import { nodesStore, terminalOf } from "@/store/nodes";
import { chatMessages } from "../messages";
import { modesShown } from "../useChatShown";

/** Strictest first. */
const MODES: readonly ChatMode[] = ["plan", "asks", "edits", "auto"];

/** `now`: in force. `next`: what follows it at the next turn. `later`: the modes that would wait for that turn if picked. */
export type ModeShown = { now: ChatMode; next?: ChatMode; later?: ChatMode[] };

/**
 * The modes of the chat on card `nodeId`, for the page. None while its thread is not read: the page then shows what the
 * engine tells it. A card not read yet (another project's) has nobody holding its next mode, which is then not in force.
 */
export function modeFor(nodeId: string, { threadId, next }: EngineChat): ModeShown | undefined {
  const chat = chatStore.getState().chats[nodeId];
  const thread = modeOfThread(chat?.records.thread) ?? modeOfThread(shellStore.getState().shell.records[threadId]);
  if (!thread) return undefined;
  const read = nodesStore.getState().nodes[nodeId] !== undefined;
  const { mode, nextMode } = read ? modesShown(thread, next) : { mode: thread, nextMode: next === thread ? undefined : next };
  const phase = chat && chatPhase(chat);
  const works = phase === "running" || phase === "stopping" || phase === "queued";
  const later = works ? MODES.slice(MODES.indexOf(thread) + 1) : [];
  return { now: mode, ...(nextMode ? { next: nextMode } : {}), ...(later.length > 0 ? { later } : {}) };
}

/** Hears the engine say another mode of a thread. What a card keeps of its own is the nodes' store's to tell. */
export function onModes(heard: () => void): () => void {
  const off = [
    shellStore.subscribe(({ shell: { records } }, { shell: { records: before } }) => {
      if (records !== before && Object.keys(records).some((id) => records[id] !== before[id] && modeOfThread(records[id]) !== modeOfThread(before[id]))) heard();
    }),
    chatStore.subscribe(({ chats }, { chats: before }) => {
      if (chats !== before && Object.keys(chats).some((id) => chats[id].records.thread !== before[id]?.records.thread && modeOfThread(chats[id].records.thread) !== modeOfThread(before[id]?.records.thread))) heard();
    }),
  ];
  return () => off.forEach((end) => end());
}

const nodeOf = (threadId: string) =>
  Object.entries(nodesStore.getState().nodes).find(([id, record]) => !nodesStore.getState().isClosed(id) && terminalOf(record)?.engine?.threadId === threadId)?.[0];

/**
 * The person's pick on the page: `{ threadId, mode, ask }`. Answered with `why` when it did not go, else null: the page
 * shows nothing of a pick before the app tells it the chat's modes. `paired`: from a browser of theirs, where a mode only
 * gets stricter, as the whole app has no picker there either.
 */
export async function pickMode(said: unknown, paired: boolean) {
  const { threadId, mode, ask } = (said ?? {}) as { threadId?: unknown; mode?: unknown; ask?: unknown };
  if (typeof threadId !== "string" || typeof ask !== "number") return null;
  const t = messages(chatMessages).mode;
  const answer = (why: string | null) => ({ dp: "modeAnswer", ask, why }) as const;
  const picked = MODES.find((one) => one === mode);
  if (!picked) return answer(t.failed);
  try {
    if (!nodeOf(threadId)) await readCardsOf([threadId]);
    const nodeId = nodeOf(threadId);
    if (!nodeId) return answer(t.failed);
    if (paired && stricter(picked, ceilingOf(nodeId)) !== picked) return answer(t.onPc);
    return answer((await setChatMode(nodeId, picked)) ? null : t.failed);
  } catch (error) {
    console.warn("a mode picked on the page was not set", error);
    return answer(`${t.failed}: ${error instanceof Error ? error.message : String(error)}`);
  }
}
