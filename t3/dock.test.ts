// @vitest-environment happy-dom
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { connectClient } from "@/chat/client/bridge";
import { dockStore } from "@/chat/terminal/dock";
import { nodesStore, type NodeRecord } from "@/store/nodes";
import { workspacesStore, type Workspace } from "@/store/workspaces";
import { pageDock } from "./dock";
import { applyEdits } from "./edits.mjs";

vi.mock("@excalidraw/excalidraw", () => ({ CaptureUpdateAction: { IMMEDIATELY: "immediately", NEVER: "never" } }));

const PAGE = "http://dp-0123456789abcdef.localhost:5555/env/thread";
const ORIGIN = new URL(PAGE).origin;

/** The page's dock and the app's bridge, joined as their messages join them. */
function joined() {
  let dock!: ReturnType<typeof pageDock>;
  const contentWindow = { postMessage: (message: { dp: string; open?: boolean }) => message.dp === "dock" && dock.hear(message.open === true) };
  const say = (data: object) => window.dispatchEvent(new MessageEvent("message", { source: contentWindow as unknown as Window, origin: ORIGIN, data: { dpClient: true, ...data } }));
  dock = pageDock({ here: (threadId) => threadId !== "new", tell: (threadId, open) => say({ terminal: { threadId, open } }) });
  const off = connectClient({ contentWindow } as unknown as HTMLIFrameElement, PAGE, "env");
  say({ ready: true });
  return { dock, off };
}

describe("the page's terminal toggle and the dock under the page", () => {
  let off = () => {};
  afterEach(() => {
    off();
    dockStore.setState({ open: false, nodeId: null, asked: false });
  });
  const chat = (threadId: string) => ({ workspaceId: "w", kind: "terminal", payload: { title: "", name: threadId, agent: "claude", cwd: `C:/${threadId}`, shell: "default", command: "", engine: { threadId, model: "m", launched: true } } }) as NodeRecord;
  /** A plain terminal in each chat's folder, so opening makes none. */
  const shell = (folder: string) => ({ workspaceId: "w", kind: "terminal", payload: { title: "", agent: "shell", cwd: `C:/${folder}`, shell: "default", command: "" } }) as NodeRecord;
  const start = () => {
    workspacesStore.setState({ projectId: "p", activeId: "w", workspaces: [{ id: "w", projectId: "p", kind: "canvas", name: "w" } as unknown as Workspace] });
    nodesStore.setState({ nodes: { a: chat("boss"), b: chat("quill"), s: shell("boss"), t: shell("quill") } });
    const page = joined();
    off = page.off;
    return page.dock;
  };

  it("opens again in one press once the dock's own chevron closed it", () => {
    const dock = start();
    dock.toggle("boss");
    expect([dockStore.getState().open, dock.state("boss")]).toEqual([true, "open"]);
    dockStore.setState({ open: false });
    expect(dock.state("boss")).toBe("closed");
    dock.toggle("boss");
    expect([dockStore.getState().open, dock.state("boss")]).toEqual([true, "open"]);
  });

  it("is one state across chats", () => {
    const dock = start();
    dock.toggle("boss");
    expect(dock.state("quill")).toBe("open");
    dock.toggle("quill");
    expect([dockStore.getState().open, dock.state("boss")]).toEqual([false, "closed"]);
    dock.toggle("boss");
    expect(dockStore.getState().open).toBe(true);
  });

  it("is off, and says nothing, where no terminal can open", () => {
    const dock = start();
    dock.toggle("new");
    expect([dockStore.getState().open, dock.state("new"), dock.state(undefined)]).toEqual([false, "off", "off"]);
  });

  it("is wired by patches that fit upstream's files, where their source is here", () => {
    const manifest = JSON.parse(readFileSync(join(__dirname, "manifest.json"), "utf8"));
    for (const name of ["PanelLayoutControls.tsx", "useChatTerminalActions.ts"]) {
      const path = `apps/web/src/components/chat/${name}`;
      const patch = manifest.patches[path];
      expect(patch.upstreamBlob).toBe(manifest.upstream[path]);
      const file = join(__dirname, "..", "vendor", "t3code", path);
      if (!existsSync(file)) continue;
      const applied = applyEdits(readFileSync(file, "utf8"), patch.edits);
      expect(applied.ok).toBe(true);
      expect(applied.code).toMatch(/dpBridge\?*\.(dockState|toggleDock)/);
    }
  });
});
