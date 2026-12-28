// @vitest-environment happy-dom
/** An agent that needs the person says so in the Chat view as on its card: one blocked, and one whose reply ends on a question. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { agentActivityStore } from "@/store/agentActivity";
import { nodesStore, type NodeRecord } from "@/store/nodes";
import { workspacesStore, type Workspace } from "@/store/workspaces";
import { openChat } from "@/engine/chatSession";
import { chatStore } from "@/engine/chatStore";
import { emptyChat, type ChatState } from "@/engine/reducer";
import { agentsMessage } from "./bridge";
import { blockedAgents, hearThread } from "./needs";

vi.mock("@excalidraw/excalidraw", () => ({ CaptureUpdateAction: { IMMEDIATELY: "immediately", NEVER: "never" } }));
vi.mock("@/engine/chatSession", async (original) => ({ ...(await original<object>()), openChat: vi.fn() }));

const chat = (threadId: string, more: object = {}) =>
  ({ workspaceId: "w", kind: "terminal", payload: { title: "", name: threadId, agent: "claude", cwd: "C:/code", shell: "default", command: "", engine: { threadId, model: "m", launched: true }, ...more } }) as NodeRecord;
const blocked = { lastReport: { status: "blocked", summary: "Which key do I use?" } };
const told = (threadId: string) => agentsMessage().agents.find((one) => one.threadId === threadId) as { blocked?: { title: string; what: string; note: string; write: string } };
const runs = (id: string, status: string) => chatStore.setState({ chats: { [id]: { ...emptyChat, launched: true, runs: { r: { id: "r", ordinal: 1, status, begun: true } } } as unknown as ChatState } });

beforeEach(() => {
  vi.clearAllMocks();
  chatStore.setState({ chats: {} });
  agentActivityStore.setState({ activities: {} });
  workspacesStore.setState({ projectId: "p", activeId: "w", workspaces: [{ id: "w", kind: "canvas", name: "w" } as unknown as Workspace] });
  nodesStore.setState({ nodes: { quill: chat("quill", blocked), robin: chat("robin") } });
});

describe("a blocked agent", () => {
  it("tells the page what it needs, in its card's words", () => {
    expect(told("quill").blocked).toEqual({ title: "Blocked: it needs an answer to go on", what: "Which key do I use?", note: "It goes on when you send it a message", write: "Write an answer" });
    expect(told("robin").blocked).toBeUndefined();
  });

  it("names the agent it told, which may answer", () => {
    nodesStore.setState({ nodes: { quill: chat("quill", { ...blocked, spawnedBy: "robin" }), robin: chat("robin") } });
    expect(told("quill").blocked?.note).toContain("robin");
  });

  it("is blocked no more once it works again", () => {
    runs("quill", "running");
    expect(told("quill").blocked).toBeUndefined();
  });

  it("counts among those who wait for the person, unless it works or waits already", () => {
    const { nodes } = nodesStore.getState();
    expect(blockedAgents(["w"], nodes, {})).toEqual([{ id: "quill", kind: "terminal", name: "quill", workspaceId: "w", since: 0, message: "Which key do I use?", decision: "blocked" }]);
    for (const activity of ["working", "waiting"]) expect(blockedAgents(["w"], nodes, { quill: { activity, since: 1 } })).toEqual([]);
    expect(blockedAgents(["other"], nodes, {})).toEqual([]);
  });
});

describe("a chat on the page's screen", () => {
  it("is read as its card would read it, so a question its reply ends on is asked, though its card was never drawn", () => {
    hearThread("robin");
    expect(openChat).toHaveBeenCalledExactlyOnceWith("robin", expect.objectContaining({ name: "robin" }));
  });

  it("is nothing for a thread with no card", () => {
    hearThread("nobody");
    expect(openChat).not.toHaveBeenCalled();
  });
});
