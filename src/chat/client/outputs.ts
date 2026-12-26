/**
 * The outputs agents show, for the Chat view's client (its other side: `t3/outputs.ts`, in the page). The page knows the calls of
 * show_output in a thread, not which output each made or changed (the engine keeps the answers out of the history), so it asks.
 * The app reads the answer itself and tells the output as its node holds it now: the canvas and the chat show one output, and a
 * change of it (its agent's, another's, an Undo) reaches both.
 *
 * What the page asks back is checked here as a press on the node is: a button sends only words that stand in that output's own
 * program, to the agent that showed it, while it runs; a link is http(s); an image is one the program names.
 */
import { messages } from "@/i18n";
import { AppError, call } from "@/ipc/invoke";
import { connected } from "@/engine/sessions";
import { loadScene } from "@/canvas/sceneCache";
import { outputMessages } from "@/nodes/output/messages";
import { openOutputTab } from "@/nodes/output/outputTabs";
import { sendFromOutput, updatedWords } from "@/nodes/output/send";
import { openLink } from "@/openui/actions";
import { markSent, onSent, sentKey, sentOf } from "@/openui/sent";
import type { OutputState } from "@/outputPage/shown";
import { nodeNameOf, nodesStore, terminalOf } from "@/store/nodes";
import { workspacesBeside } from "@/store/places";
import { isCanvas } from "@/store/workspaces";
import { showOnCanvas } from "../chatViewStore";

/** The most calls one question may name, and the longest id. */
const MOST = 200;
const LONGEST = 400;

/** The words of show_output's answer that name its output (`@/mcp/messages` `output`: its link). */
const NAMED = /dummyplane:\/\/output\/([\w-]+)/;
/** The tool, by the name each CLI gives it. */
export const isShowOutput = (name: unknown) => typeof name === "string" && /(?:^|[^a-z])dummyplane[^a-z]+show_output$/.test(name);

/** What each call made or changed: an answer never changes. Null: it showed nothing (refused). */
const made = new Map<string, string | null>();

/** Every text an answer holds, whatever its CLI wraps it in. */
function textOf(value: unknown, depth = 0): string {
  if (depth > 6) return "";
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value.slice(0, 32).map((one) => textOf(one, depth + 1)).join("\n");
  return typeof value === "object" && value !== null ? Object.values(value).slice(0, 32).map((one) => textOf(one, depth + 1)).join("\n") : "";
}

async function madeBy(threadId: string, itemId: string): Promise<string | null> {
  const known = made.get(itemId);
  if (known !== undefined) return known;
  const connection = await connected();
  const { item } = ((await connection.call("orchestration.getTurnItem", { threadId, itemId })) ?? {}) as { item?: { toolName?: unknown; status?: unknown; output?: unknown; toolSource?: { key?: unknown } } };
  const ours = isShowOutput(item?.toolName) || (item?.toolSource?.key === "mcp:dummyplane" && item.toolName === "show_output");
  const id = ours && item?.status === "completed" ? (NAMED.exec(textOf(item.output))?.[1] ?? null) : null;
  made.set(itemId, id);
  return id;
}

const recordOf = (id: string) => {
  const { nodes, isClosed } = nodesStore.getState();
  const record = nodes[id];
  return record?.kind === "output" && !isClosed(id) ? record : undefined;
};

/** Output `id` as its node holds it. `chat`: the node of the chat it is shown in. */
export function outputState(id: string, chat?: string | null): OutputState {
  const record = recordOf(id);
  if (!record) return { gone: true };
  const { title, ui, source, updatedAt } = record.payload;
  const agent = nodesStore.getState().nodes[source];
  const name = terminalOf(agent) ? nodeNameOf(agent) : "";
  const updated = updatedWords(updatedAt);
  return {
    title: title || messages(outputMessages).untitled,
    ui,
    ...(name && source !== chat ? { from: messages(outputMessages).from(name) } : {}),
    ...(updated ? { updated } : {}),
    sent: sentOf(id),
    hears: terminalOf(agent) !== undefined,
  };
}

/** The texts written in a program: what a button of it can say. */
export function wordsIn(ui: string): Set<string> {
  const words = new Set<string>();
  for (const [literal] of ui.matchAll(/"(?:[^"\\]|\\[^])*"/g)) {
    try {
      words.add((JSON.parse(literal.replaceAll("\n", "\\n").replaceAll("\r", "\\r").replaceAll("\t", "\\t")) as string).trim());
    } catch {
      // Not a text a button could send.
    }
  }
  return words;
}

/** The calls the page asked about, and the outputs it was told of, for one page. `tell` says a message to it. */
export function outputsFor(tell: (message: object) => void, nodeOf: (threadId: string) => string | null) {
  /** Output → the chat's node it was asked for, and what the page was last told. */
  const watched = new Map<string, { chat: string | null; said: string }>();
  let live = true;

  const states = (ids: Iterable<string>) => {
    const outputs: Record<string, OutputState> = {};
    for (const id of ids) {
      const seen = watched.get(id);
      if (!seen) continue;
      const state = outputState(id, seen.chat);
      const said = JSON.stringify(state);
      if (said === seen.said) continue;
      seen.said = said;
      outputs[id] = state;
    }
    return outputs;
  };

  async function asked(said: unknown) {
    const { threadId, items } = (said ?? {}) as { threadId?: unknown; items?: unknown };
    if (typeof threadId !== "string" || threadId.length > LONGEST || !Array.isArray(items)) return;
    const chat = nodeOf(threadId);
    const wanted = items.filter((id): id is string => typeof id === "string" && id.length <= LONGEST).slice(0, MOST);
    // An output of a canvas not read yet is not one that is gone: the canvases of the chat's project, shown or not.
    const at = chat ? nodesStore.getState().nodes[chat]?.workspaceId : undefined;
    await Promise.allSettled((at ? workspacesBeside(at) : []).filter(isCanvas).map(({ id }) => loadScene(id)));
    const answers = await Promise.all(wanted.map(async (item) => [item, await madeBy(threadId, item).catch(() => undefined)] as const));
    if (!live) return;
    for (const [, id] of answers) if (id) watched.set(id, { chat, said: "" });
    const known = answers.filter((answer): answer is readonly [string, string | null] => answer[1] !== undefined);
    tell({ dp: "outputs", items: Object.fromEntries(known), unread: answers.flatMap(([item, id]) => (id === undefined ? [item] : [])), outputs: states(known.flatMap(([, id]) => (id ? [id] : []))) });
  }

  async function image(id: string, path: string, ask: number) {
    const record = recordOf(id);
    const refused = (kind: string) => tell({ dp: "outputImage", ask, refused: kind });
    if (!record || !record.payload.ui.includes(path)) return refused("invalidInput");
    try {
      tell({ dp: "outputImage", ask, frame: await call<ArrayBuffer | number[]>("read_output_image", { path }) });
    } catch (error) {
      refused(error instanceof AppError ? error.kind : "io");
    }
  }

  /** A press in a block: of an output this page was told of alone. */
  function pressed(said: unknown) {
    const { id, press, message, label, url, path, ask } = (said ?? {}) as Record<string, unknown>;
    if (typeof id !== "string" || !watched.has(id)) return;
    const record = recordOf(id);
    if (!record) return;
    if (press === "tab") openOutputTab(id);
    if (press === "canvas") showOnCanvas(id);
    if (press === "link" && typeof url === "string") openLink(url);
    if (press === "image" && typeof path === "string" && path && typeof ask === "number") void image(id, path, ask);
    if (press === "send" && typeof message === "string" && typeof label === "string") {
      const words = wordsIn(record.payload.ui);
      if (!message.trim() || !words.has(message.trim())) return;
      // A label the program does not hold is the message's own start, as the kit's rows say it.
      const said = words.has(label.trim()) ? label : message.slice(0, 48);
      if (sendFromOutput(id, message, said)) markSent(id, sentKey(label, message));
    }
  }

  let queued: ReturnType<typeof setTimeout> | undefined;
  const changed = () => {
    if (watched.size === 0) return;
    queued ??= setTimeout(() => {
      queued = undefined;
      const outputs = states(watched.keys());
      if (Object.keys(outputs).length > 0) tell({ dp: "outputs", items: {}, unread: [], outputs });
    }, 60);
  };
  const off = [nodesStore.subscribe((now, before) => (now.nodes !== before.nodes || now.isClosed !== before.isClosed) && changed()), onSent(changed)];
  return {
    asked: (said: unknown) => void asked(said),
    pressed,
    stop() {
      live = false;
      clearTimeout(queued);
      for (const end of off) end();
    },
  };
}
