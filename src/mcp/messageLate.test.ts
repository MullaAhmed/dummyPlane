// @vitest-environment happy-dom
/**
 * message_agent answers before a chat at work has read the message (`TOLD_WITHIN_MS`): the message still arrives. The
 * line queue, the lines and the mailbox are the app's own here; only the app's side in Rust and the scene stand in.
 */
import { mockIPC } from "@tauri-apps/api/mocks";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { withAgentLink } from "@/agents/wires";
import { canvasStore } from "@/canvas/canvasStore";
import { chatStore } from "@/engine/chatStore";
import { emptyChat, type ChatState } from "@/engine/reducer";
import { forgetLetters } from "@/engine/together/mailbox";
import { createNodeElement } from "@/canvas/nodeElement";
import { agentActivityStore } from "@/store/agentActivity";
import { nodesStore } from "@/store/nodes";
import { terminalStatusStore } from "@/store/terminalStatus";
import { workspacesStore } from "@/store/workspaces";
import { SENT_WITHIN_MS, TOLD_WITHIN_MS } from "./linkTools";
import { answer } from "./router";

const app = vi.hoisted(() => ({ box: [] as { id: string; text: string }[], handed: undefined as undefined | ((handed: { nodeId: string; ids: string[] }) => void) }));
const session = vi.hoisted(() => ({ send: vi.fn() }));
vi.mock("@excalidraw/excalidraw", () => ({ CaptureUpdateAction: { IMMEDIATELY: "immediately", NEVER: "never" } }));
vi.mock("@/ipc/engine", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/ipc/engine")>()),
  enginePostLetter: vi.fn(async (_nodeId: string, id: string, text: string) => void app.box.push({ id, text })),
  engineTakeLetters: vi.fn(async () => app.box.splice(0)),
  onLettersHanded: vi.fn(async (handler: typeof app.handed) => {
    app.handed = handler;
    return () => undefined;
  }),
}));
vi.mock("@/engine/chatSession", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/engine/chatSession")>()), sendChatLine: session.send }));

const element = (id: string, x: number) => ({ ...createNodeElement("terminal", { x, y: 0 }), id }) as unknown as ExcalidrawElement;
const run = (status: string): ChatState => ({ ...emptyChat, launched: true, runs: { r1: { id: "r1", ordinal: 1, status, begun: true } } });
const cyborgIs = (status: "running" | "completed") => {
  chatStore.setState({ chats: { cyborg: run(status) }, links: {} });
  agentActivityStore.getState().apply({ nodeId: "cyborg", activity: status === "running" ? "working" : "idle", since: 1 });
};
const message = async () => {
  const told = answer({ callId: 1, nodeId: "batman", method: "tools/call", params: { name: "message_agent", arguments: { agent: "Cyborg", text: "Rebase, please." } } }) as Promise<{ content: { text: string }[] }>;
  return (await told).content[0].text;
};

beforeEach(async () => {
  vi.useFakeTimers();
  mockIPC(() => undefined);
  app.box.length = 0;
  session.send.mockReset().mockResolvedValue(undefined);
  forgetLetters();
  workspacesStore.setState({ activeId: "w1" });
  let scene: readonly ExcalidrawElement[] = withAgentLink([element("batman", 0), element("cyborg", 1200)], "batman", "cyborg");
  canvasStore.setState({ api: { getSceneElements: () => scene, getSceneElementsIncludingDeleted: () => scene, updateScene: (update: { elements?: typeof scene }) => void (scene = update.elements ?? scene) } as never });
  for (const [id, name] of [["batman", "Batman"], ["cyborg", "Cyborg"]]) {
    await nodesStore.getState().create(id, { workspaceId: "w1", kind: "terminal", payload: { title: "", name, agent: "claude", cwd: "C:/code", shell: "default", command: "", engine: { threadId: `t-${id}`, model: "m", launched: true } } as never });
    terminalStatusStore.getState().set(id, { state: "running" });
  }
});
afterEach(() => {
  forgetLetters();
  vi.useRealTimers();
});

it("a chat at work reads the message at its next step, after its sender was answered", async () => {
  cyborgIs("running");
  const since = Date.now();
  const told = message();
  await vi.advanceTimersByTimeAsync(TOLD_WITHIN_MS);
  // Not "it got it": it did not yet.
  expect(await told).toMatch(/^Cyborg is at work: dummyPlane hands it your message after its current step/);
  expect(Date.now() - since).toBeLessThanOrEqual(500);
  await vi.advanceTimersByTimeAsync(8000);
  // Its hook hands over what waits after its next call.
  const handed = app.box.splice(0);
  expect(handed.map(({ text }) => text)).toEqual([expect.stringContaining("Message from Batman")]);
  app.handed?.({ nodeId: "cyborg", ids: handed.map(({ id }) => id) });
  expect(chatStore.getState().chats.cyborg.entries).toEqual([expect.objectContaining({ handed: true, text: expect.stringContaining("Rebase, please.") })]);
  cyborgIs("completed");
  await vi.advanceTimersByTimeAsync(100);
  expect(session.send).not.toHaveBeenCalled();
});

it("a chat whose turn ends with no other step gets it as a message, after its sender was answered", async () => {
  cyborgIs("running");
  const told = message();
  await vi.advanceTimersByTimeAsync(TOLD_WITHIN_MS);
  await told;
  cyborgIs("completed");
  await vi.advanceTimersByTimeAsync(100);
  expect(session.send).toHaveBeenCalledExactlyOnceWith("cyborg", expect.stringContaining("Rebase, please."), expect.anything());
});

it("a chat at rest that takes a second to start is waited for: the answer says it was sent, not that it is at work", async () => {
  cyborgIs("completed");
  session.send.mockImplementation(() => new Promise((resolve) => setTimeout(resolve, 1000)));
  const told = message();
  await vi.advanceTimersByTimeAsync(1000);
  expect(await told).toMatch(/^Sent to Cyborg\./);
});

it("a chat at rest the engine has not answered for yet: the answer says it is not delivered", async () => {
  cyborgIs("completed");
  session.send.mockImplementation(() => new Promise(() => undefined));
  const told = message();
  await vi.advanceTimersByTimeAsync(SENT_WITHIN_MS);
  expect(await told).toMatch(/^Your message to Cyborg is on its way, not delivered yet/);
});
