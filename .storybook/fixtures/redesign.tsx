/*
 * The scene of the redesign mock-ups, for the Redesign stories (src/redesign/): eight agents in two groups as the
 * mock-ups draw them, and what puts a whole screen of it in a story.
 */
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { waitFor } from "storybook/test";
import { canvasStore } from "@/canvas/canvasStore";
import { createNodeElement, nodeLink } from "@/canvas/nodeElement";
import { setLivePtys } from "@/nodes/terminal/registry";
import { deciderWaitsStore } from "@/store/deciderWaits";
import { agentAnswers, type AgentSeed, type GroupSeed } from "./agents";
import { frameElement } from "./agentsArea";
import { exampleNotifications } from "./notifications";
import { PROJECT_ID } from "./names";
import { exampleProjects } from "./projects";
import type { Fixtures } from "./index";

const MB_IN_GB = 1 / 1024;

export const SCENE_GROUPS: GroupSeed[] = [
  { id: "g-project", name: "example-project", role: "general" },
  { id: "g-index", name: "dummyindex", role: "docs" },
];

const AGENTS: AgentSeed[] = [
  { id: "t-hulk", name: "Hulk", state: "working", minutes: 7, group: "g-project", ramGb: 1.9, payload: { title: "Sign-in rework", model: "claude-opus-5-5" } },
  { id: "t-thor", name: "Thor", state: "waiting", minutes: 2, group: "g-project", ramGb: 820 * MB_IN_GB, message: "Run the migration on the staging database?", payload: { title: "Sign-in endpoints", spawnedBy: "t-hulk", model: "claude-sonnet-5-5" } },
  { id: "t-wanda", name: "Wanda", agent: "codex", state: "done", minutes: 3, group: "g-project", ramGb: 510 * MB_IN_GB, summary: "Docs check: 4 links fixed, 1 left.", payload: { title: "Docs check", model: "gpt-6-sol" } },
  { id: "t-rogue", name: "Rogue", agent: "gemini", state: "stopped", group: "g-project", payload: { title: "Repo questions" } },
  { id: "t-storm", name: "Storm", state: "stopped", group: "g-project", payload: { title: "Lint sweep", model: "claude-haiku-5-5", stoppedIdle: true } },
  { id: "t-nehemia", name: "Nehemia", state: "failed", minutes: 5, group: "g-project", summary: "End-to-end test: the sign-in page never loads", payload: { title: "End-to-end test", spawnedBy: "t-hulk" } },
  { id: "t-loki", name: "Loki", agent: "grok", state: "working", minutes: 12, group: "g-index", ramGb: 4.6, payload: { title: "Index the repo", model: "grok-5" } },
  { id: "t-sif", name: "Sif", state: "waiting", minutes: 1, group: "g-index", ramGb: 410 * MB_IN_GB, message: "Re-index the whole repo, or only src/?", payload: { title: "Playbooks", autonomous: true, model: "claude-sonnet-5-5" } },
];

/** The eight, each with its task beside its name in a header, as the mock-ups say it. */
export const SCENE_AGENTS: AgentSeed[] = AGENTS.map((agent) => ({ ...agent, payload: { ...agent.payload, task: agent.payload?.title } }));

/** The home screen's projects, their live agents as the mock-up counts them. */
export function sceneProjects() {
  const [project, plane, index] = exampleProjects();
  return [
    { ...project, workspaceCount: 1 },
    { ...plane, liveAgents: 0, liveAgentIds: [] },
    { ...index, workspaceCount: 1, lastOpenedAt: Date.now() - 12 * 60_000, liveAgents: 2, liveAgentIds: ["t-loki", "t-sif"] },
  ];
}

/** The whole scene; Sif's question is the Decider's, so Sif reads "With the Decider". */
export function sceneFixtures(more: Fixtures = {}): Fixtures {
  return {
    agents: SCENE_AGENTS,
    groups: SCENE_GROUPS,
    projects: sceneProjects(),
    notifications: exampleNotifications(),
    ...more,
    // The waiting chip asks whose project each agent is.
    ipc: { projects_of_nodes: Object.fromEntries(SCENE_AGENTS.map((agent) => [agent.id, PROJECT_ID])), ...more.ipc },
    apply: async () => {
      deciderWaitsStore.setState({ autonomous: { "t-sif": true } });
      await more.apply?.();
    },
  };
}

/* ---------- The scene on the real canvas ---------- */

/** Where each terminal stands, its top left, at the size of a terminal node; the frames around them. */
const PLACES: Record<string, [number, number]> = {
  "t-hulk": [90, 120], "t-thor": [850, 120],
  "t-wanda": [90, 600], "t-nehemia": [850, 600],
  "t-storm": [90, 1080], "t-rogue": [850, 1080],
  "t-loki": [2130, 120], "t-sif": [2130, 600],
};
const FRAMES = { "g-project": [56, 72, 1548, 1488], "g-index": [2096, 72, 788, 1008] } as const;

/** Without who spawned whom: the app would lay the families out as trees, and the mock-ups keep the grid. */
const CANVAS_AGENTS: AgentSeed[] = SCENE_AGENTS.map((agent) => ({ ...agent, payload: { ...agent.payload, spawnedBy: undefined } }));

/** The view the mock-ups stand on: 50 %, the first row clear of the title bar and the tabs, which lie over the canvas. */
const VIEW = { scrollX: 0, scrollY: 144, zoom: 0.5 };

/** What `load_workspace` answers: the terminals in their two frames. */
export function sceneCanvas() {
  const terminals = CANVAS_AGENTS.map((agent) => {
    const [x, y] = PLACES[agent.id];
    const element = createNodeElement("terminal", { x: 0, y: 0 });
    return { ...element, id: agent.id, link: nodeLink("terminal", agent.id), frameId: agent.group, x, y, width: 716, height: 436 };
  });
  const frames = SCENE_GROUPS.map((group) => {
    const [x, y, width, height] = FRAMES[group.id as keyof typeof FRAMES];
    const base = frameElement(group.id, group.name, x, y);
    return { ...base, width, height, customData: { dummyplane: { kind: "group", role: group.role, pantheon: "marvel" } } };
  });
  return { elementsJson: JSON.stringify([...terminals, ...frames]), appStateJson: JSON.stringify({ scrollX: VIEW.scrollX, scrollY: VIEW.scrollY, zoom: { value: VIEW.zoom } }), files: [], nodes: [] };
}

/** The fixtures of the project view with the scene on its canvas (Shell/ProjectView's recipe). */
export function sceneView(apply?: () => void): Fixtures {
  return sceneFixtures({
    agents: CANVAS_AGENTS,
    ipc: {
      ...agentAnswers(CANVAS_AGENTS),
      load_workspace: sceneCanvas(),
      git_status: { branch: "main", changed: 2 },
      "plugin:window|is_maximized": false,
      save_scene: null,
      git_worktree: null,
      pty_resize: null,
    },
    apply: () => {
      setLivePtys(SCENE_AGENTS.filter((a) => a.state !== "stopped").map((a) => a.id));
      apply?.();
    },
  });
}

/** A play function: the view back where the mock-ups stand (or at `view`), once the app has placed its own on load. */
export async function placeView(view: { scrollX: number; scrollY: number; zoom: number } = VIEW) {
  const api = await waitFor(() => {
    const found = canvasStore.getState().api;
    if (!found || found.getSceneElements().length === 0) throw new Error("The canvas is not up yet");
    return found;
  });
  await new Promise((done) => setTimeout(done, 800));
  api.updateScene({ appState: { scrollX: view.scrollX, scrollY: view.scrollY, zoom: { value: view.zoom as never } } });
}

/* ---------- The mock-ups ---------- */

/** The mock-up folders: the redesign as drawn, its first Aurora version, its 85 % panes. */
export type MockupSet = "after" | "after-aurora" | "after-85";

/** `meta.args` and `meta.argTypes` of a Redesign file: which folder of mock-ups stands on the right. */
export const MOCKUP_ARGS = { mockups: "after" as MockupSet };
export const MOCKUP_ARG_TYPES = {
  mockups: { control: "inline-radio" as const, options: ["after", "after-aurora", "after-85"], description: "Which render of the mock-up: current, the older Aurora one, 85 % panes" },
};

/** A story's Docs description: the FounderOS idea, what changes, what to know when comparing. */
export function describeRedesign(idea: string, changes: string[], notes: string[] = []) {
  const list = (items: string[]) => items.map((item) => `- ${item}`).join("\n");
  const story = [`**Idea:** ${idea}`, "**What changes**", list(changes), ...(notes.length ? ["**Note**", list(notes)] : [])].join("\n\n");
  return { description: { story } };
}

/**
 * A figure per row, each as wide as the story (Compare sets them side by side by default): a whole screen and its
 * mock-up then stand one over the other at the same scale.
 */
export function Stacked({ children }: { children: ReactNode }) {
  return <div className="[&_figure]:w-full [&_figure>div]:w-full [&_img]:self-start">{children}</div>;
}

/** `meta.args` and `meta.argTypes` of a file with a `Screen`: on in the frame, off in the story. */
export const BARE_ARGS = { bare: false };
export const BARE_ARG_TYPES = { bare: { table: { disable: true } } };

/**
 * Today's side of a whole screen: this same story with `bare` on, in a frame of its own of `width` × `height`, scaled
 * to its room, for looking only. A frame, because the canvas puts the page's scroll back to 0 (@/canvas/scrollPin) and
 * an open dialog locks it: drawn in the page itself, either would keep the mock-up below out of reach.
 */
export function Screen({ id, globals, width = 1440, height = 900 }: { id: string; globals: Record<string, unknown>; width?: number; height?: number }) {
  const look = `palette:${String(globals.palette)};ground:${String(globals.ground)}`;
  return (
    <Fit width={width} height={height}>
      <iframe title="Today" tabIndex={-1} src={`iframe.html?id=${id}&viewMode=story&args=bare:!true&globals=${look}`} className="pointer-events-none block border-0" style={{ width, height }} />
    </Fit>
  );
}

/** `children` drawn at `width` × `height`, scaled down to the room it has. Not for the canvas itself: Excalidraw measures itself. */
export function Fit({ width, height, children }: { width: number; height: number; children: ReactNode }) {
  const room = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  useLayoutEffect(() => {
    const element = room.current;
    if (!element) return;
    const read = () => setScale(Math.min(1, element.clientWidth / width));
    read();
    const observer = new ResizeObserver(read);
    observer.observe(element);
    return () => observer.disconnect();
  }, [width]);
  return (
    <div ref={room} className="w-full overflow-hidden" style={{ maxWidth: width, height: height * scale }}>
      <div style={{ width, height, transform: `scale(${scale})`, transformOrigin: "top left" }}>{children}</div>
    </div>
  );
}
