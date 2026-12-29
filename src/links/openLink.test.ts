// @vitest-environment happy-dom
import { beforeEach, expect, it, vi } from "vitest";

vi.mock("@excalidraw/excalidraw", () => ({}));
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { info: vi.fn(), success: vi.fn(), error: vi.fn() }) }));
vi.mock("@/lib/errorToast", () => ({ toastError: vi.fn() }));
vi.mock("@/engine/sessions", () => ({ connected: vi.fn(async () => ({})) }));
vi.mock("@/engine/conversations", () => ({ openConversation: vi.fn(async () => ({ ok: true, nodeId: "ada", workspaceId: "w1" })) }));
vi.mock("./resolve", () => ({ ownerOf: vi.fn(async () => "engine") }));
vi.mock("./showChat", () => ({ showChatThread: vi.fn(async () => true) }));
vi.mock("./homeThread", () => ({ showHomeThread: vi.fn(async () => undefined) }));

import { toast } from "sonner";
import { openConversation } from "@/engine/conversations";
import { shellStore } from "@/engine/roster";
import { toastError } from "@/lib/errorToast";
import { workspacesStore } from "@/store/workspaces";
import { showHomeThread } from "./homeThread";
import { openLinkText, openThreadLink } from "./openLink";
import { ownerOf } from "./resolve";
import { showChatThread } from "./showChat";

const ENV = "42918a75-1b2c-4d3e-8f90-0123456789ab";
const THREAD = "a146d979-0b1c-4d2e-9f30-abcdefabcdef";
const IMPORT = `import:claudeAgent:${THREAD}`;

beforeEach(() => {
  vi.clearAllMocks();
  workspacesStore.setState({ activeId: "w1", workspaces: [{ id: "w1", kind: "canvas" } as never] });
  shellStore.setState({ shell: { ...shellStore.getState().shell, records: {}, archived: {} } });
});

it("opens our engine's thread through openConversation and shows it in the Chat view", async () => {
  await openThreadLink({ environmentId: ENV, threadId: THREAD }, "outside");
  expect(openConversation).toHaveBeenCalledWith({ thread: THREAD }, expect.objectContaining({ workspaceId: "w1" }));
  expect(showChatThread).toHaveBeenCalledWith(THREAD);
  // A link passes nothing else: no mode, no folder, no message.
  expect(vi.mocked(openConversation).mock.calls[0][1]).not.toHaveProperty("ceiling");
});

it("asks the person before a link from outside brings a conversation in, and does nothing on no", async () => {
  vi.mocked(toast.info).mockImplementationOnce(((_: unknown, options: { cancel: { onClick: () => void } }) => {
    options.cancel.onClick();
    return 1;
  }) as never);
  await openThreadLink({ environmentId: ENV, threadId: IMPORT }, "outside");
  expect(toast.info).toHaveBeenCalledTimes(1);
  expect(openConversation).not.toHaveBeenCalled();
  vi.mocked(toast.info).mockImplementationOnce(((_: unknown, options: { action: { onClick: () => void } }) => {
    options.action.onClick();
    return 1;
  }) as never);
  await openThreadLink({ environmentId: ENV, threadId: IMPORT }, "outside");
  expect(openConversation).toHaveBeenCalledWith({ thread: IMPORT }, expect.anything());
});

it("shows a thread of the person's own upstream app read only, and says plainly when a thread cannot be reached", async () => {
  vi.mocked(ownerOf).mockResolvedValueOnce("t3-home");
  await openThreadLink({ environmentId: ENV, threadId: THREAD }, "person");
  expect(showHomeThread).toHaveBeenCalledWith({ environmentId: ENV, threadId: THREAD }, "w1");
  vi.mocked(ownerOf).mockResolvedValueOnce("unknown");
  await openThreadLink({ environmentId: ENV, threadId: THREAD }, "person");
  expect(toastError).toHaveBeenCalledWith("dummyPlane cannot reach this thread", expect.anything());
  expect(openConversation).not.toHaveBeenCalled();
});

it.each([
  "dummyplane://open?url=https%3A%2F%2Fevil.com%2Fthreads%2Fa%2Fb",
  `dummyplane://send?url=${encodeURIComponent(`https://app.t3.codes/threads/${ENV}/${THREAD}`)}&text=rm`,
  `https://app.t3.codes/threads/${ENV}/..%2F..%2Fsecrets`,
  "javascript:alert(1)",
  "dummyplane://terminal/batman",
  `https://app.t3.codes/threads/${ENV}/${THREAD}\n--approve`,
])("does nothing with the hostile link %s", (link) => {
  expect(openLinkText(link, "outside")).toBe(false);
  expect(ownerOf).not.toHaveBeenCalled();
});
