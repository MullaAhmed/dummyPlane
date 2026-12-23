// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { nodesStore, type NodeRecord } from "@/store/nodes";
import { workspacesStore, type Workspace } from "@/store/workspaces";
import { agentsMessage, connectClient } from "./bridge";

vi.mock("@excalidraw/excalidraw", () => ({ CaptureUpdateAction: { IMMEDIATELY: "immediately", NEVER: "never" } }));

const PAGE = "http://dp-0123456789abcdef.localhost:5555/env/thread";
const ORIGIN = new URL(PAGE).origin;

/** A frame whose window records what the app posts to it. */
function frame() {
  const posted: { message: unknown; origin: string }[] = [];
  const contentWindow = { postMessage: (message: unknown, origin: string) => posted.push({ message, origin }) };
  return { iframe: { contentWindow } as unknown as HTMLIFrameElement, posted };
}

const from = (source: unknown, origin: string, data: unknown) => window.dispatchEvent(new MessageEvent("message", { source: source as Window, origin, data }));

describe("the app's side of the handshake (N5)", () => {
  let off = () => {};
  afterEach(() => off());

  it("answers the page's hello to the proxy's origin alone, and nothing else", () => {
    const { iframe, posted } = frame();
    off = connectClient(iframe, PAGE, "env");
    from(iframe.contentWindow, ORIGIN, { dpClient: true, hello: true });
    expect(posted).toEqual([{ message: { dp: "hello" }, origin: ORIGIN }]);
  });

  it("answers no hello from another origin or another window", () => {
    const { iframe, posted } = frame();
    off = connectClient(iframe, PAGE, "env");
    from(iframe.contentWindow, "http://evil.localhost", { dpClient: true, hello: true });
    from({ postMessage: vi.fn() }, ORIGIN, { dpClient: true, hello: true });
    expect(posted).toEqual([]);
  });
});

describe("what the client lists", () => {
  it("is the canvas's chats: a closed card's thread is not listed", async () => {
    const chat = (threadId: string, workspaceId = "w") => ({ workspaceId, kind: "terminal", payload: { title: "", name: threadId, agent: "claude", cwd: "C:/api", shell: "default", command: "", engine: { threadId, model: "m" } } }) as NodeRecord;
    workspacesStore.setState({ projectId: "p", activeId: "w", workspaces: [{ id: "w", kind: "canvas", name: "w" } as unknown as Workspace] });
    nodesStore.setState({ nodes: { a: chat("boss"), b: chat("quill"), c: chat("other-project", "elsewhere") } });
    expect(agentsMessage().listed.sort()).toEqual(["boss", "quill"]);
    nodesStore.getState().close("b");
    expect(agentsMessage().listed).toEqual(["boss"]);
  });
});
