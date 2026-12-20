/** "Put on the canvas": a chat's browser as a node beside its card, joined to it as what an agent makes is. */
import { linkGroupOptions } from "@/agents/agentLinks";
import { withItemPlaced } from "@/agents/agentWork";
import { NODE_GAP } from "@/agents/groupLayout";
import { laneCovers } from "@/agents/laneCover";
import { sceneAccess } from "@/agents/sceneAccess";
import { withWire } from "@/agents/wires";
import { signalEntrance } from "@/canvas/entranceSignal";
import { createNodeElement, NODE_SIZE } from "@/canvas/nodeElement";
import { showOnCanvas } from "@/chat/chatViewStore";
import { toastError } from "@/lib/errorToast";
import { messages } from "@/i18n";
import { nodesStore } from "@/store/nodes";
import { browserNodeMessages } from "./messages";
import { chatOfBrowser } from "./link";

/** One put at a time: a second click before the first has written finds its node, and makes no other. */
let chain: Promise<unknown> = Promise.resolve();

export function putBrowserOnCanvas(chatId: string): Promise<void> {
  const run = chain.then(() => put(chatId));
  chain = run.catch(() => undefined);
  return run.catch((error: unknown) => void toastError(messages(browserNodeMessages).putFailed, { error }));
}

/** The chat's browser node, made when it has none, then shown: a chat has one. */
async function put(chatId: string): Promise<void> {
  const chat = nodesStore.getState().nodes[chatId];
  if (chat?.kind !== "terminal") return;
  const { workspaceId } = chat;
  const scene = sceneAccess(workspaceId);
  if (!scene) throw new Error("The canvas is not loaded");
  const there = scene.elements().find((e) => !e.isDeleted && chatOfBrowser(e, nodesStore.getState().nodes) === chatId);
  if (there) return showOnCanvas(there.id);
  const card = scene.elements().find((e) => e.id === chatId && !e.isDeleted);
  if (!card) throw new Error("The chat's card is not on the canvas");
  const { width, height } = NODE_SIZE.browser;
  const element = createNodeElement("browser", { x: card.x + card.width + NODE_GAP + width / 2, y: card.y + height / 2 });
  // The node's row comes before its element: a scene save purges the rows of nodes it does not list.
  await nodesStore.getState().create(element.id, { workspaceId, kind: "browser", payload: { chatId } });
  const now = sceneAccess(workspaceId);
  if (!now) throw new Error("The canvas is not loaded");
  now.write(withWire(withItemPlaced(now.elements(), element, chatId, linkGroupOptions(workspaceId), laneCovers(workspaceId)), chatId, element.id));
  signalEntrance(element.id);
  showOnCanvas(element.id);
}
