/*
 * What the browser's stories stand on: a made engine (its link, its tabs, its switch) and a made page, drawn on a
 * canvas and handed over as the engine hands a frame. No real site, no network. `live.ts` and `access.ts` are spied
 * on in preview.tsx.
 */
import { mocked } from "storybook/test";
import { readAgentBrowser, setAgentBrowser } from "@/engine/browser/access";
import type { Size, ViewportSetting } from "@/engine/browser/devices";
import { downloadFile, followBrowser, openPicture, uploadFiles } from "@/engine/browser/live";
import type { PreviewStreamControl, PreviewStreamDownload } from "@/engine/browser/stream";
import { applyList, noTabs, type BrowserTab } from "@/engine/browser/tabs";
import { engineLink } from "@/engine/link";
import { shellStore } from "@/engine/roster";
import { emptyShell } from "@/engine/shell";
import type { EngineLink } from "@/engine/supervisor";
import { nodesStore, type NodeRecord } from "@/store/nodes";
import { projectsStore } from "@/store/projects";

const FOLDER = "D:/Projects/example-project";

export interface BrowserScene {
  tabs?: BrowserTab[];
  /** The list as it is told next: what an agent did after the pane was opened. */
  later?: BrowserTab[];
  controller?: PreviewStreamControl["controller"];
  dialog?: PreviewStreamControl["dialog"];
  download?: PreviewStreamDownload;
  /** Whether agents may use the browser in the project. */
  agents?: boolean;
  link?: EngineLink;
  /** The browser is still starting: no picture yet. */
  starting?: boolean;
}

export const webTab = (tabId: string, title: string, url: string, more: Partial<BrowserTab> = {}): BrowserTab => ({
  threadId: "thread-quill",
  tabId,
  navStatus: { _tag: "Success", url, title },
  canGoBack: true,
  canGoForward: false,
  runtime: "server",
  updatedAt: "2026-01-01T00:00:00.000Z",
  ...more,
});

export const TABS = [webTab("a", "Quill notes", "http://localhost:5173/notes"), webTab("b", "Release checklist", "https://example.com/checklist")];
export const phoneViewport: ViewportSetting = { _tag: "preset", presetId: "iphone-12-pro", width: 390, height: 844 };

/** A made page at this size: a head, a title, lines of text, two buttons and a list. */
async function drawnPage({ width, height }: Size): Promise<ArrayBuffer> {
  const canvas = new OffscreenCanvas(width, height);
  const g = canvas.getContext("2d")!;
  const narrow = width < 560;
  const pad = narrow ? 20 : 48;
  const fill = (color: string, x: number, y: number, w: number, h: number, r = 0) => {
    g.fillStyle = color;
    g.beginPath();
    g.roundRect(x, y, w, h, r);
    g.fill();
  };
  const write = (text: string, x: number, y: number, size: number, color = "#1d232b", weight = 400) => {
    g.fillStyle = color;
    g.font = `${weight} ${size}px system-ui, sans-serif`;
    g.fillText(text, x, y);
  };
  fill("#ffffff", 0, 0, width, height);
  fill("#f2f4f7", 0, 0, width, 56);
  write("Quill", pad, 36, 18, "#1d232b", 700);
  if (!narrow) ["Notes", "Lists", "Settings"].forEach((item, i) => write(item, pad + 100 + i * 80, 35, 14, "#5b6573"));
  write("Release checklist", pad, 112, narrow ? 26 : 32, "#1d232b", 700);
  write("Three things left before Friday.", pad, 144, 15, "#5b6573");
  fill("#2f5bd8", pad, 168, 128, 38, 8);
  write("Add a task", pad + 28, 192, 14, "#ffffff", 600);
  fill("#eef1f5", pad + 140, 168, 100, 38, 8);
  write("Share", pad + 170, 192, 14);
  ["Write the upgrade notes", "Check the sign-in page on a phone", "Tag the build", "Tell the team"].forEach((task, i) => {
    const y = 232 + i * 56;
    if (y + 44 > height) return;
    fill("#f7f8fa", pad, y, width - pad * 2, 44, 8);
    g.strokeStyle = "#9aa4b2";
    g.strokeRect(pad + 14, y + 14, 16, 16);
    write(task, pad + 44, y + 28, 14);
  });
  return (await canvas.convertToBlob({ type: "image/jpeg", quality: 0.92 })).arrayBuffer();
}

/** Lays in the chat "Quill" of example-project and the made engine of `scene`. Returns what puts the link back. */
export function browserScene(scene: BrowserScene = {}): () => void {
  const link: EngineLink = scene.link ?? { phase: "connected", generation: 1 };
  const was = { link: Object.getOwnPropertyDescriptor(engineLink, "link")!, connection: Object.getOwnPropertyDescriptor(engineLink, "connection")! };
  Object.defineProperty(engineLink, "link", { configurable: true, get: () => link });
  Object.defineProperty(engineLink, "connection", { configurable: true, get: () => (link.phase === "connected" ? {} : null) });
  const chat: NodeRecord = {
    workspaceId: "story",
    kind: "terminal",
    payload: { title: "Quill", name: "Quill", agent: "claude", cwd: FOLDER, shell: "default", command: "", engine: { threadId: "thread-quill", model: "claude-sonnet-5-5" } },
  };
  nodesStore.setState((s) => ({ nodes: { ...s.nodes, quill: chat } }));
  shellStore.setState({ shell: { ...emptyShell, sequence: 1, projects: { p1: { id: "p1", title: "example-project", workspaceRoot: FOLDER } } } });
  projectsStore.setState({ view: "project", activeId: "p1", projects: [{ id: "p1", name: "example-project", path: FOLDER, position: 0, lastOpenedAt: 0, workspaceCount: 1, missing: false, liveAgents: 0 }] });

  let on = scene.agents === true;
  mocked(readAgentBrowser).mockImplementation(async () => on);
  mocked(setAgentBrowser).mockImplementation(async (_connection, _project, next) => (on = next));
  mocked(uploadFiles).mockImplementation(async () => {});
  mocked(downloadFile).mockImplementation(async () => new Blob(["example"]));
  mocked(followBrowser).mockImplementation((_threadId, onState) => {
    const tabs = scene.tabs ?? TABS;
    let state = noTabs;
    let stopped = false;
    queueMicrotask(() => {
      if (stopped || link.phase !== "connected") return;
      state = applyList(state, { sessions: tabs, serverEpoch: "story", revision: 1 });
      onState(state);
      if (!scene.later) return;
      state = applyList(state, { sessions: scene.later, serverEpoch: "story", revision: 2 });
      onState(state);
    });
    return {
      state: () => state,
      open: async () => tabs[0],
      resize: async () => {},
      close: async () => {},
      select: () => {},
      stop: () => {
        stopped = true;
      },
    };
  });
  mocked(openPicture).mockImplementation((target, events) => {
    let stopped = false;
    const shown = (scene.tabs ?? TABS).find((tab) => tab.tabId === target.tabId);
    const viewport = shown?.viewport;
    const fixed = viewport && viewport._tag !== "fill" ? viewport : null;
    const paint = async (size: Size) => {
      const frame = await drawnPage(size);
      if (stopped) return;
      events.onViewport({ width: size.width, height: size.height });
      events.onFrame(frame);
    };
    setTimeout(() => {
      if (stopped) return;
      events.onConnectedChange(true);
      events.onControl?.({ canOperate: true, controller: scene.controller ?? "you", generation: 1, dialog: scene.dialog ?? null });
      if (scene.starting) return;
      void paint(fixed ?? { width: 960, height: 640 });
      if (scene.download) events.onDownload?.(scene.download);
    });
    return {
      send: (input) => {
        if (input.type === "resize" && !fixed && !scene.starting) void paint(input);
        return true;
      },
      setPaused: () => {},
      setFrameCap: () => true,
      stop: () => {
        stopped = true;
      },
    };
  });

  return () => {
    Object.defineProperty(engineLink, "link", was.link);
    Object.defineProperty(engineLink, "connection", was.connection);
  };
}
