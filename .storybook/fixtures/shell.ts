/*
 * What the shell's and the palette's stories stand on, beside the shared fixtures: a canvas view and a stand-in for
 * Excalidraw's API, the usage the CLIs report, the diagnostics, and agents in another project.
 */
import { agentsStore } from "@/agents/agentsStore";
import type { Diagnostics } from "@/app/diagnostics";
import { canvasStore, type CanvasView } from "@/canvas/canvasStore";
import type { TokenReport } from "@/ipc/tokens";
import { agentActivityStore } from "@/store/agentActivity";
import { nodesStore } from "@/store/nodes";
import { terminalStatusStore } from "@/store/terminalStatus";
import { workspaceProjectsStore } from "@/store/workspaceProjects";
import type { Workspace } from "@/store/workspaces";
import { codexUsageStore } from "@/usage/codexUsage";
import { geminiUsageStore } from "@/usage/geminiUsage";
import { usageStore } from "@/usage/usageStore";
import { terminalRecord, type AgentSeed, type GroupSeed } from "./agents";
import { PROJECT_ID, WORKSPACE_ID } from "./names";

/* ---------- The canvas ---------- */

export function seedCanvasView(view: Partial<CanvasView>) {
  canvasStore.setState((s) => ({ view: { ...s.view, ...view } }));
}

/** The scene of `agents` and `groups` as Excalidraw holds it, as far as "Go to" reads it: frames, then terminals. */
export function exampleScene(agents: readonly AgentSeed[], groups: readonly GroupSeed[]) {
  const frames = groups.map((group, i) => ({
    type: "frame",
    id: group.id,
    name: group.name,
    x: i * 1800,
    y: 0,
    width: 1600,
    height: 1000,
    isDeleted: false,
    customData: { dummyplane: { kind: "group", role: group.role ?? "general", pantheon: group.pantheon ?? "marvel" } },
  }));
  const terminals = agents.map((agent, i) => ({
    type: "embeddable",
    id: agent.id,
    frameId: agent.group ?? null,
    x: (i % 4) * 400,
    y: Math.floor(i / 4) * 400 + 40,
    width: 360,
    height: 300,
    isDeleted: false,
    customData: { kind: "terminal" },
  }));
  return [...frames, ...terminals];
}

/** Excalidraw's imperative API, as far as the shell calls it: it takes every write and keeps nothing. */
export function stubCanvasApi(elements: readonly unknown[] = [], appState: Record<string, unknown> = {}) {
  const app = { currentItemStrokeColor: "#1e1e1e", currentItemStrokeWidth: 2, selectedElementIds: {}, ...appState };
  const api = {
    getSceneElements: () => elements,
    getSceneElementsIncludingDeleted: () => elements,
    getAppState: () => app,
    updateScene: () => {},
    setActiveTool: () => {},
    scrollToContent: () => {},
  };
  canvasStore.setState({ api: api as never });
}

/* ---------- Workspaces ---------- */

const workspace = (id: string, name: string, position: number, patch: Partial<Workspace> = {}): Workspace => ({
  id,
  projectId: PROJECT_ID,
  name,
  position,
  pantheon: null,
  kind: "canvas",
  folder: null,
  ...patch,
});

/** One of every kind of tab: two canvases (one in a folder of its own), Code, Memory, Settings and an output. */
export const SHELL_WORKSPACES: Workspace[] = [
  workspace(WORKSPACE_ID, "Workspace 1", 0),
  workspace("w2", "Backend", 1, { folder: "D:/Projects/example-project/api" }),
  workspace("w-code", "Code", 2, { kind: "code" }),
  workspace("w-notes", "Memory", 3, { kind: "notes" }),
  workspace("w-settings", "Settings", 4, { kind: "settings" }),
  workspace("w-output", "Test results", 5, { kind: "output", output: { nodeId: "o-1", canvasId: WORKSPACE_ID } }),
];

/** More tabs than a window holds: the row scrolls and fades at its cut edge. */
export const MANY_WORKSPACES: Workspace[] = [
  workspace(WORKSPACE_ID, "Workspace 1", 0),
  ...["Sign-in rework", "Billing page", "Index the repo", "Release notes", "Search and filters", "Onboarding", "Accessibility pass", "Performance", "Docs"].map((name, i) =>
    workspace(`w-${i + 2}`, name, i + 1),
  ),
];

/* ---------- Agents in other projects ---------- */

export interface ElsewhereSeed {
  id: string;
  name: string;
  /** "p-dummyplane" or "p-example-index"; left out, its project is not known yet. */
  projectId?: string;
  message?: string;
  minutes?: number;
}

export const ELSEWHERE: ElsewhereSeed[] = [
  { id: "t-loki2", name: "Loki", projectId: "p-dummyplane", minutes: 9, message: "Keep the old settings file, or move it?" },
  { id: "t-sif2", name: "Sif", projectId: "p-example-index", minutes: 4, message: "Which of the two parsers should stay? Both pass the tests, one is half the size but drops comments." },
];

/** Agents waiting in projects not on screen: nodes in a workspace of their own, running, asking. */
export function seedElsewhere(agents: readonly ElsewhereSeed[]) {
  const now = Date.now();
  for (const agent of agents) {
    const workspaceId = agent.projectId ? `w-of-${agent.projectId}` : "w-unknown";
    const record = terminalRecord({ id: agent.id, name: agent.name, state: "waiting" });
    nodesStore.setState((s) => ({ nodes: { ...s.nodes, [agent.id]: { ...record, workspaceId } } }));
    terminalStatusStore.setState((s) => ({ statuses: { ...s.statuses, [agent.id]: { state: "running" } } }));
    agentActivityStore.setState((s) => ({
      activities: { ...s.activities, [agent.id]: { activity: "waiting", since: now - (agent.minutes ?? 2) * 60_000, ...(agent.message ? { message: agent.message } : {}) } },
    }));
    if (agent.projectId) workspaceProjectsStore.setState((s) => ({ projectOf: { ...s.projectOf, [workspaceId]: agent.projectId! } }));
  }
}

/* ---------- Usage ---------- */

export interface UsageSeed {
  /** Percent used of Claude's session, week and Fable week. Null: that CLI sent no plan limits. */
  claude?: { session: number; week: number; fable?: number } | null;
  codex?: boolean;
  gemini?: boolean;
  /** No session at all: the meter is not drawn. */
  none?: boolean;
}

function claudeStatus(id: string, model: [string, string], cost: number, limits: UsageSeed["claude"], now: number) {
  const soon = Math.round(now / 1000);
  return {
    session_id: id,
    model: { id: model[0], display_name: model[1] },
    cost: { total_cost_usd: cost, total_api_duration_ms: 754_000, total_duration_ms: 3_960_000, total_lines_added: 412, total_lines_removed: 88 },
    context_window: { total_input_tokens: 1_820_000, total_output_tokens: 141_000, used_percentage: 46 },
    prompt_cache: { warm: true, hit_ratio: 0.91, expires_at: soon + 240, ttl: "5m" },
    ...(limits
      ? {
          rate_limits: {
            five_hour: { used_percentage: limits.session, resets_at: soon + 2 * 3600 },
            seven_day: { used_percentage: limits.week, resets_at: soon + 3 * 86_400 },
            ...(limits.fable === undefined ? {} : { seven_day_fable: { used_percentage: limits.fable, resets_at: soon + 3 * 86_400 } }),
          },
        }
      : {}),
  };
}

/** The three CLIs found, and what this run's sessions reported: Claude's status lines, a Codex rollout, a Gemini file. */
export function seedUsage({ claude = { session: 42, week: 31, fable: 18 }, codex = false, gemini = false, none = false }: UsageSeed = {}) {
  agentsStore.setState({ agents: (["claude", "codex", "gemini"] as const).map((id) => ({ id, available: true })), loaded: true });
  if (none) return;
  const now = Date.now();
  usageStore.getState().apply({ nodeId: "t-hulk", account: "a", status: claudeStatus("s-hulk", ["claude-opus-5-5", "Opus 5.5"], 4.21, claude, now) }, now);
  usageStore.getState().apply({ nodeId: "t-thor", account: "a", status: claudeStatus("s-thor", ["claude-sonnet-5-5", "Sonnet 5.5"], 0.87, claude, now) }, now);
  if (codex) {
    codexUsageStore.getState().apply(
      {
        nodeId: "t-wanda",
        sessionId: "c-wanda",
        planType: "plus",
        primary: { usedPercent: 74, windowMinutes: 300, resetsAt: now + 3_600_000 },
        secondary: { usedPercent: 22, windowMinutes: 10_080, resetsAt: now + 4 * 86_400_000 },
        tokens: { input: 210_000, cachedInput: 90_000, output: 18_000, reasoning: 4_000, total: 232_000 },
        contextWindow: 272_000,
      },
      now,
    );
  }
  if (gemini) {
    geminiUsageStore.getState().apply({ nodeId: "t-rogue", sessionId: "g-rogue", tokens: { input: 80_000, output: 6_000, cached: 12_000, thoughts: 900, tool: 0, total: 86_900 }, model: "gemini-pro" }, now);
  }
}

/** Thirty days of Claude's logs: quiet weekends, one busy day, two of this canvas's agents and the rest. */
export function exampleTokenReport(now = Date.now()): TokenReport {
  const day = 86_400_000;
  const counts = (n: number) => ({ input: n * 2_000, output: n * 900, cacheRead: n * 9_000, cacheWrite: n * 1_100 });
  const load = [3, 5, 8, 6, 2, 0, 0, 7, 9, 12, 10, 4, 1, 0, 11, 14, 9, 26, 8, 0, 1, 13, 10, 15, 7, 2, 0, 9, 16, 12];
  return {
    days: load.map((n, i) => ({ date: new Date(now - (load.length - 1 - i) * day).toISOString().slice(0, 10), counts: counts(n * 10) })),
    sessions: [
      { sessionId: "s-hulk", model: "claude-opus-5-5", counts: counts(900) },
      { sessionId: "s-thor", model: "claude-sonnet-5-5", counts: counts(410) },
      { sessionId: "s-other", model: "claude-haiku-5-5", counts: counts(120) },
    ],
    models: [
      { model: "claude-opus-5-5", counts: counts(1_500) },
      { model: "claude-sonnet-5-5", counts: counts(800) },
      { model: "claude-haiku-5-5", counts: counts(140) },
    ],
    filesScanned: 214,
    truncated: false,
  };
}

/* ---------- Troubleshooting ---------- */

export function exampleDiagnostics(patch: Partial<Diagnostics> = {}): Diagnostics {
  return {
    version: "0.9.0",
    os: "Windows 11 (10.0.26300)",
    agents: [
      { id: "claude", path: "~/AppData/Roaming/npm/claude.cmd" },
      { id: "codex", path: "~/.bun/bin/codex.exe" },
      { id: "gemini", path: null },
    ],
    git: "git version 2.51.0.windows.1",
    gitBash: "C:/Program Files/Git/bin/bash.exe",
    server: true,
    dataDir: "~/AppData/Roaming/dummyplane",
    logDir: "~/AppData/Local/dummyplane/logs",
    ...patch,
  };
}
