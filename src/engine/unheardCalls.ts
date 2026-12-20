// A chat in auto asks nothing by itself: its delete question is our hook's alone, and Claude may not send it (a setting
// of a project's can keep it from being sent). The engine shows each tool step with Claude's id of the call, which the
// hook is given too: a step that ran and the app's server was never asked about says the hook was not heard, so the turn
// is stopped and the chat says why. It can only tell after the first such step has run, or once one has run for a while.

import { messages } from "@/i18n";
import { engineMissedCalls } from "@/ipc/engine";
import { chatStore } from "./chatStore";
import { engineMessages } from "./messages";
import { withError } from "./reducer";

/** A step that has been running this long without our having been asked stops the turn too: a long delete must not finish. */
export const WAIT_MS = 5000;

type Raw = Record<string, unknown>;

const object = (value: unknown): Raw | undefined => (typeof value === "object" && value !== null ? (value as Raw) : undefined);

interface Step {
  call: string;
  tool: string;
  /** When it began, in ms since 1970. */
  began: number;
  /** It ran: it ended well, or what it printed is there or was left out of the stream, a failed one's too. */
  ran: boolean;
}

/** A tool step of Claude's, with the id its hook was given; null for any other item. */
function stepOf(item: Raw): Step | null {
  const ref = object(item.nativeItemRef);
  if (ref?.driver !== "claudeAgent" || typeof ref.nativeId !== "string") return null;
  const named = item.type === "dynamic_tool" && typeof item.toolName === "string" ? item.toolName : null;
  const tool = item.type === "command_execution" ? "Bash" : item.type === "file_change" ? "Edit" : named;
  if (tool === null) return null;
  // A chat's command steps carry neither words nor code, only that they were left out (tried on the engine, 0.1.16).
  const printed = (item.output !== undefined && item.output !== null && item.output !== "") || item.outputOmitted === true;
  return { call: ref.nativeId, tool, began: Date.parse(String(item.startedAt)), ran: printed || typeof item.exitCode === "number" || item.status === "completed" };
}

const itemsOf = (nodeId: string): Raw[] => Object.values(chatStore.getState().chats[nodeId]?.records.items ?? {}) as Raw[];

/** Watches every chat's steps, stopping with `stop` the turn of one that ran unasked. Returns how to end the watching. */
export function watchUnheard(stop: (nodeId: string) => void): () => void {
  /** The calls the server was asked about, or is being. */
  const looked = new Set<string>();
  const timers = new Map<string, ReturnType<typeof setTimeout>>();

  const look = async (nodeId: string, steps: Step[]) => {
    for (const step of steps) {
      looked.add(step.call);
      clearTimeout(timers.get(step.call));
      timers.delete(step.call);
    }
    const { since, calls } = await engineMissedCalls(steps.map(({ call, tool }) => ({ call, tool })));
    // One that began before the server did was not for this server to hear.
    if (!steps.some((step) => calls.includes(step.call) && step.began >= since)) return;
    stop(nodeId);
    chatStore.getState().update(nodeId, (chat) => withError(chat, messages(engineMessages).unasked));
  };
  const ask = (nodeId: string, steps: Step[]) => void look(nodeId, steps).catch((error: unknown) => console.warn("steps not looked up", error));

  const unwatch = chatStore.subscribe((state, before) => {
    for (const [nodeId, chat] of Object.entries(state.chats)) {
      if (chat.records.items === before.chats[nodeId]?.records.items) continue;
      const ran: Step[] = [];
      for (const item of Object.values(chat.records.items) as Raw[]) {
        const step = stepOf(item);
        if (!step || looked.has(step.call)) continue;
        if (step.ran) ran.push(step);
        else if (item.status === "running" && !timers.has(step.call)) {
          timers.set(
            step.call,
            setTimeout(() => {
              const now = itemsOf(nodeId).find((one) => object(one.nativeItemRef)?.nativeId === step.call && stepOf(one) !== null);
              if (now?.status === "running" && !looked.has(step.call)) ask(nodeId, [step]);
              else timers.delete(step.call);
            }, WAIT_MS),
          );
        }
      }
      if (ran.length > 0) ask(nodeId, ran);
    }
  });
  return () => {
    unwatch();
    timers.forEach(clearTimeout);
  };
}
