/**
 * The model and the effort of a chat, for the Chat view's client: the card's own list, names and words (`../ModelMenu.tsx`,
 * `../EffortChoice.tsx`), and what the chat runs on as its card says it. A pick there is made here, by the card's own code.
 */
import { engineModelsStore, listedAs, MODEL_SWITCHES, runsLabel, switchesOf, windowNow, windowsOf, type ContextWindow, type ModelSwitch } from "@/agents/engineModels";
import { effortLevelsShown, engineEffort, fitEffort } from "@/agents/modelEfforts";
import { subagentSettingsStore } from "@/app/subagentSettings";
import { canvasMessages } from "@/canvas/messages";
import { readCardsOf } from "@/engine/cardsAnywhere";
import { setChatEffort, setChatModel, setChatSwitch } from "@/engine/chatCommands";
import { chatStore } from "@/engine/chatStore";
import { chatPhase } from "@/engine/reducer";
import { messages } from "@/i18n";
import { readEffort, type EffortLevel } from "@/mission/router";
import { modelList, SEARCH_FROM, type ClaudeChoice } from "@/modelProxy/modelList";
import { proxyModelsStore } from "@/modelProxy/models";
import type { EngineChat } from "@/nodes/types";
import { nodesStore, terminalOf } from "@/store/nodes";
import { chatMessages } from "../messages";
import { switchWords } from "../switchWords";

/** A model as the page offers it: by its name, with what can be picked beside it. `usual`: the level it runs at with none picked. */
export interface OfferedModel {
  model: string;
  name: string;
  levels: readonly EffortLevel[];
  usual: EffortLevel;
  switches: readonly ModelSwitch[];
  /** Where it has more than one. */
  windows?: readonly ContextWindow[];
}

const offered = ({ model, modelLabel: name }: ClaudeChoice): OfferedModel => {
  const windows = windowsOf(model);
  return { model, name, levels: effortLevelsShown(null, model, false), usual: engineEffort(model), switches: switchesOf(model), ...(windows.length > 0 ? { windows } : {}) };
};

/** The list, and the words over it, for every chat of the page. */
export function modelsMessage() {
  const { own, proxy, older } = modelList(proxyModelsStore.getState().list, engineModelsStore.getState().models);
  const { model, modelHint, modelLater, proxyModels, olderModels, searchModels, noModel, effort, effortHint, effortLater } = messages(chatMessages).field;
  const { efforts, chatModelFailed: failed } = messages(canvasMessages).selection;
  return {
    dp: "models",
    models: {
      own: own.map(offered),
      proxy: proxy.map(offered),
      older: older.map(offered),
      searchFrom: SEARCH_FROM,
      words: { model, modelHint, modelLater, proxyModels, olderModels, searchModels, noModel, effort, effortHint, effortLater, switches: switchWords(), efforts, failed },
    },
  } as const;
}

/** Tells the page the list now, and again when the proxy's or the engine's changes (`changed`: what each chat can do with it), or what Ultracode comes to. Answers the end of it. */
export function sayModels(tell: (message: ReturnType<typeof modelsMessage>) => void, changed: () => void): () => void {
  const say = () => tell(modelsMessage());
  const again = () => {
    say();
    changed();
  };
  const off = [proxyModelsStore.subscribe((state, before) => state.list !== before.list && again()), engineModelsStore.subscribe(again), subagentSettingsStore.subscribe((state, before) => state.terminals !== before.terminals && say())];
  say();
  return () => off.forEach((end) => end());
}

/** What the chat on card `nodeId` runs on, as the card's two buttons say it. `works`: a pick counts from the next message. */
export function modelFor(nodeId: string, { model, effort, fast, ultracode, thinking, contextWindow }: EngineChat) {
  const chat = chatStore.getState().chats[nodeId];
  const phase = chat && chatPhase(chat);
  const level = readEffort(fitEffort(model, effort ?? engineEffort(model)));
  const held = windowNow(windowsOf(model), contextWindow);
  return { ...offered({ model, modelLabel: runsLabel(model) }), model: listedAs(model), ...(held ? { contextWindow: held } : {}), ...(level ? { effort: level } : {}), ...(fast ? { fast } : {}), ...(ultracode ? { ultracode } : {}), ...(thinking === false ? { thinking } : {}), ...(phase === "running" || phase === "stopping" ? { works: true } : {}) };
}

const nodeOf = (threadId: string) =>
  Object.entries(nodesStore.getState().nodes).find(([id, record]) => !nodesStore.getState().isClosed(id) && terminalOf(record)?.engine?.threadId === threadId)?.[0];

/** The one thing `change` picks, made on card `nodeId`; undefined when it names nothing a chat has. */
function made(nodeId: string, change: Record<string, unknown>): Promise<boolean> | undefined {
  if (typeof change.model === "string" && change.model) return setChatModel(nodeId, change.model);
  const effort = readEffort(change.effort);
  if (effort) return setChatEffort(nodeId, effort);
  const model = terminalOf(nodesStore.getState().nodes[nodeId])?.engine?.model ?? "";
  const held = windowsOf(model).find(({ id }) => id === change.contextWindow);
  if (held) return setChatSwitch(nodeId, "contextWindow", held.id);
  const name = MODEL_SWITCHES.find((one) => typeof change[one] === "boolean");
  return name && setChatSwitch(nodeId, name, change[name] as boolean);
}

/**
 * The person's pick on the page: `{ threadId, change, ask }`, with one of model, effort, a switch or contextWindow in `change`.
 * Answered with `why` when it did not go, else null, and with what the chat runs on now, which the page then shows at once.
 */
export async function pickModel(said: unknown) {
  const { threadId, change, ask } = (said ?? {}) as { threadId?: unknown; change?: unknown; ask?: unknown };
  if (typeof threadId !== "string" || typeof ask !== "number" || !change || typeof change !== "object") return null;
  const { chatModelFailed: failed } = messages(canvasMessages).selection;
  const answer = (why: string | null, nodeId?: string) => {
    const engine = nodeId && terminalOf(nodesStore.getState().nodes[nodeId])?.engine;
    return { dp: "modelAnswer", ask, why, ...(nodeId && engine ? { now: modelFor(nodeId, engine) } : {}) } as const;
  };
  try {
    if (!nodeOf(threadId)) await readCardsOf([threadId]);
    const nodeId = nodeOf(threadId);
    const done = nodeId && made(nodeId, change as Record<string, unknown>);
    return answer(done && (await done) ? null : failed, nodeId);
  } catch (error) {
    console.warn("a model picked on the page was not set", error);
    return answer(`${failed}: ${error instanceof Error ? error.message : String(error)}`);
  }
}
