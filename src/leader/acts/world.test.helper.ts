/**
 * What the acts' tests share: a window that shows project "a", and project "b" beside it with a chat (Bea), an agent in a
 * terminal (Cli) and a board, over an engine that keeps what it is told. The engine and the toasts are stand-ins; the
 * acts, the stores and what they call are the app's own.
 */
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { expect, vi } from "vitest";
import { canvasAgentsStore } from "@/agents/canvasAgents";
import { pausedStore } from "@/agents/broadcast";
import { onRecord } from "@/notifications/capture";
import { forgetScene } from "@/canvas/sceneCache";
import { forgetReadProjects } from "@/engine/cardsAnywhere";
import { closeChat } from "@/engine/chatSession";
import { chatStore } from "@/engine/chatStore";
import { FakeConnection } from "@/engine/ported/fakeConnection";
import { superviseEngine, type EngineSupervisor } from "@/engine/supervisor";
import type { ActArgs, Acted, ActName, Asked } from "@/follower/actWire";
import { agentActivityStore } from "@/store/agentActivity";
import { nodesStore } from "@/store/nodes";
import { projectsStore, type Project } from "@/store/projects";
import { terminalStatusStore } from "@/store/terminalStatus";
import { workspacesStore } from "@/store/workspaces";
import { runAct } from "./all";
import { createActs, type Browser } from "./run";
import { isPaired } from "../install";
import { actMessages } from "./messages";
import { tellDone } from "./tell";

const mocks = vi.hoisted(() => ({ link: null as unknown }));
vi.mock("@excalidraw/excalidraw", () => ({
  CaptureUpdateAction: { IMMEDIATELY: "immediately", NEVER: "never" },
  newElementWith: (element: { version: number }, change: object) => ({ ...element, ...change, version: element.version + 1 }),
}));
vi.mock("@/engine/link", async (original) => ({
  ...(await original<object>()),
  get engineLink() {
    return mocks.link;
  },
  warmEngine: () => undefined,
}));
vi.mock("@/engine/engine", async (original) => ({ ...(await original<object>()), ensureKit: () => Promise.resolve(), ensureProject: () => Promise.resolve("project-1"), chatKit: () => Promise.resolve("dp-1") }));
vi.mock("@/ipc/engine", async (original) => ({ ...(await original<object>()), engineBindChat: () => Promise.resolve(), engineUnbindChat: () => Promise.resolve(), engineStart: vi.fn() }));

export const LAPTOP: Browser = { id: "d1", name: "Chrome on Windows" };
export const TABLET: Browser = { id: "d2", name: "Safari on iPad" };
export const refused = (why: string) => expect.objectContaining({ state: "refused", why }) as Acted;

const payload = (name: string, more: object) => JSON.stringify({ title: "", name, agent: "claude", cwd: "C:/b", shell: "default", command: "", ...more });
const project = (id: string) => ({ id, name: id, path: `C:/${id}`, lastOpenedAt: 0, missing: false }) as Project;
const placed = (id: string, kind: string) => ({ id, type: "embeddable", link: `dummyplane://${kind}/${id}`, x: 0, y: 0, width: 400, height: 300, version: 1, versionNonce: 1, isDeleted: false, frameId: null, boundElements: null });
export interface Row {
  id: string;
  kind: string;
  payloadJson: string;
}
export const row = (id: string, name: string, more: object): Row => ({ id, kind: "terminal", payloadJson: payload(name, more) });
const ROWS: Row[] = [
  row("bea", "Bea", { engine: { threadId: "t1", model: "m", mode: "auto", launched: true } }),
  row("cli", "Cli", { sessionId: "s" }),
  { id: "board", kind: "kanban", payloadJson: JSON.stringify({ title: "b", columns: [], cards: {} }) },
];

export async function startWorld({ rows = ROWS, answers = {} }: { rows?: Row[]; answers?: Record<string, unknown> } = {}) {
  const world = {
    /** The engine's thread as it stands from here on. */
    projection: {} as object,
    /** What the engine was told to do. */
    sent: [] as Record<string, unknown>[],
    /** Every command that reached Rust. */
    commands: [] as string[],
    /** What the window said was done, and by whom. */
    told: [] as string[],
    /** The key of each, for its Undo. */
    keys: [] as string[],
    said: [] as Acted[],
    /** The browsers on the PC's list. */
    paired: [LAPTOP.id, TABLET.id],
    /** Its tab was closed, or its connection cut: all the window hears of a Remove too. */
    left: () => acts.left(1),
    async ask<Name extends ActName>(act: Name, args: ActArgs[Name], browser = LAPTOP): Promise<Acted> {
      const id = crypto.randomUUID();
      await acts.heard(1, browser, id, { act, args } as Asked);
      return world.said.findLast((one) => one.acted === id)!;
    },
    end() {
      for (const id of Object.keys(chatStore.getState().links)) closeChat(id);
      (mocks.link as EngineSupervisor).release();
      unhear();
      chatStore.setState({ chats: {}, links: {} } as never);
      clearMocks();
      vi.restoreAllMocks();
      vi.useRealTimers();
    },
  };
  const acts = createActs({ epoch: "run-1", run: runAct, isPaired, dropped: (browser, act) => act !== "became" && tellDone(browser, { workspaceId: "", what: actMessages.asked[act], did: actMessages.told.dropped }), say: (_, acted) => world.said.push(acted) });
  const unhear = onRecord((one) => {
    const [who, did] = (one.description ?? "").split(" · ");
    if (one.key) world.keys.push(one.key);
    world.told.push(`${who}: ${one.title}, ${did}`);
  });

  const connection = new FakeConnection();
  vi.spyOn(connection, "call").mockImplementation(((tag: string, args: Record<string, unknown>) => {
    if (tag === "orchestration.dispatchCommand" || tag === "orchestration.launchThread") world.sent.push(args);
    return Promise.resolve({});
  }) as never);
  const stream = connection.stream.bind(connection);
  vi.spyOn(connection, "stream").mockImplementation(((tag: string, args: unknown, on: (item: unknown) => void) => {
    const made = stream(tag, args as never, on as never);
    if (tag === "orchestration.subscribeThread") connection.streams.at(-1)!.give({ kind: "snapshot", snapshotSequence: 1, projection: { thread: { id: "t1", projectId: "project-1" }, ...world.projection } });
    return made;
  }) as never);
  mocks.link = superviseEngine({ connect: () => Promise.resolve(connection), probe: () => Promise.resolve(), isBlocked: () => false });

  mockIPC((cmd, raw) => {
    const args = (raw ?? {}) as { projectId: string; id: string };
    world.commands.push(cmd);
    if (cmd in answers) return answers[cmd];
    if (cmd === "web_access_state") return { devices: world.paired.map((id) => ({ id, rights: ["chats", "app"] })) };
    if (cmd === "list_workspaces") return [{ id: `${args.projectId}1`, projectId: args.projectId, name: "One", position: 0, pantheon: null, kind: "canvas", folder: null }];
    if (cmd === "agent_nodes") return args.projectId === "b" ? rows.filter((one) => one.kind !== "kanban").map((one) => ({ ...one, workspaceId: "b1" })) : [];
    if (cmd === "list_closed_workspaces") return [];
    if (cmd === "load_workspace") return { elementsJson: JSON.stringify(args.id === "b1" ? rows.map((one) => placed(one.id, one.kind)) : []), appStateJson: null, files: [], nodes: args.id === "b1" ? rows : [] };
    return null;
  });
  for (const id of ["a1", "b1"]) {
    forgetScene(id);
    // What a test before closed is not closed in this one.
    nodesStore.getState().forgetWorkspace(id);
  }
  nodesStore.setState({ nodes: {} });
  canvasAgentsStore.setState({ byProject: {} });
  terminalStatusStore.setState({ statuses: {} });
  agentActivityStore.setState({ activities: {} });
  pausedStore.setState({ pausedAt: {} });
  forgetReadProjects();
  projectsStore.setState({ projects: [project("a"), project("b")], activeId: "a", view: "project" });
  workspacesStore.setState({ projectId: null, workspaces: [], held: {}, closed: [], activeId: null, lastCanvasId: null });
  await workspacesStore.getState().load("a");
  return world;
}
export type World = Awaited<ReturnType<typeof startWorld>>;
