import { beforeEach, expect, it, vi } from "vitest";

const openConversation = vi.fn();
const chatOfThread = vi.fn();
vi.mock("@/engine/conversations", () => ({ openConversation: (...args: unknown[]) => openConversation(...args) }));
vi.mock("@/engine/continueAsChat", () => ({ chatOfThread: (id: string) => chatOfThread(id) }));
vi.mock("@/store/workspaces", () => ({ workspacesStore: { getState: () => ({ activeId: "w1" }) } }));
vi.mock("@/canvas/canvasStore", () => ({ canvasStore: { getState: () => ({ view: {} }) } }));
vi.mock("@/agents/placement", () => ({ viewportCenter: () => ({ x: 0, y: 0 }) }));
vi.mock("@/shell/lane", () => ({ currentWorkArea: () => ({}) }));
const openChatView = vi.fn();
vi.mock("../chatViewStore", () => ({ openChatView: (id: string) => openChatView(id) }));

const { showChatThread } = await import("./show");

beforeEach(() => {
  vi.clearAllMocks();
  openConversation.mockResolvedValue({ ok: true, nodeId: "n1" });
});

it("opens nothing for an imported thread without its own card: a held import, or a copy of a chat's session", async () => {
  chatOfThread.mockReturnValue(undefined);
  expect(await showChatThread("import:claudeAgent:s1")).toBe(false);
  expect(openConversation).not.toHaveBeenCalled();
  expect(openChatView).not.toHaveBeenCalled();
});

it("shows an import that is already a chat, and any other thread", async () => {
  chatOfThread.mockReturnValue("n1");
  expect(await showChatThread("import:claudeAgent:s1")).toBe(true);
  chatOfThread.mockReturnValue(undefined);
  expect(await showChatThread("t-1")).toBe(true);
  expect(openChatView).toHaveBeenCalledWith("n1");
});
