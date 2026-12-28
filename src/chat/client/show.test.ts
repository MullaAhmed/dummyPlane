import { beforeEach, expect, it, vi } from "vitest";

const openConversation = vi.fn();
const chatOfThread = vi.fn();
vi.mock("@/engine/conversations", () => ({ openConversation: (...args: unknown[]) => openConversation(...args) }));
vi.mock("@/engine/continueAsChat", () => ({ chatOfThread: (id: string) => chatOfThread(id) }));
vi.mock("@/store/screen", () => ({ screenTabId: () => "w1" }));
vi.mock("@/canvas/canvasStore", () => ({ canvasStore: { getState: () => ({ view: {} }) } }));
vi.mock("@/agents/placement", () => ({ viewportCenter: () => ({ x: 0, y: 0 }) }));
vi.mock("@/shell/lane", () => ({ currentWorkArea: () => ({}) }));
const openChatView = vi.fn();
const openThreadView = vi.fn();
vi.mock("../chatViewStore", () => ({ openChatView: (id: string) => openChatView(id), openThreadView: (id: string) => openThreadView(id) }));

const page = vi.hoisted(() => ({ on: true, archivedAt: null as string | null, card: null as object | null, read: vi.fn(() => Promise.resolve()) }));
vi.mock("./ChatClientWorkspace", () => ({ chatClientStore: { getState: () => ({ page: page.on ? { environmentId: "env" } : "off" }) } }));
vi.mock("@/engine/manage/live", () => ({ loadArchive: page.read, chatChanges: { view: () => ({ "t-1": { archivedAt: page.archivedAt } }) } }));
vi.mock("@/engine/openThread", () => ({ cardOfThread: async () => page.card, closedCardOf: () => null }));
const { showChatThread } = await import("./show");

beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(page, { on: true, archivedAt: null, card: null });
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

it("shows an archived chat as it is, in the page: it stays in the archive, and gets no card", async () => {
  page.archivedAt = "2026-12-28T10:00:00.000Z";
  expect(await showChatThread("t-1")).toBe(true);
  expect(openThreadView).toHaveBeenCalledExactlyOnceWith("t-1");
  expect(openConversation).not.toHaveBeenCalled();
});

it("goes to the card an archived chat still has, and takes it out where there is no page to show it", async () => {
  page.archivedAt = "2026-12-28T10:00:00.000Z";
  page.card = { nodeId: "n1", workspaceId: "w1" };
  await showChatThread("t-1");
  page.card = null;
  page.on = false;
  await showChatThread("t-1");
  expect(openThreadView).not.toHaveBeenCalled();
  expect(openConversation).toHaveBeenCalledTimes(2);
});
