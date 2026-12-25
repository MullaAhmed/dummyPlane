import { expect, it } from "vitest";
import type { NotificationEntry } from "@/notifications/store";
import type { AgentActivity } from "@/store/agentActivity";
import type { NodeRecord } from "@/store/nodes";
import type { Project } from "@/ipc/db";
import type { TerminalStatus } from "@/store/terminalStatus";
import { finishedToday, readHome, type HomeInput } from "./homeView";

const project = (id: string, liveAgentIds: string[] = []): Project => ({ id, name: id, path: `C:/${id}`, position: 0, lastOpenedAt: 0, workspaceCount: 1, missing: false, liveAgents: liveAgentIds.length, liveAgentIds });

const terminal = (workspaceId: string, name: string, more: object = {}): NodeRecord => ({ workspaceId, kind: "terminal", payload: { title: name, name, agent: "claude", cwd: "C:/x", shell: "default", command: "", ...more } });

const running: TerminalStatus = { state: "running" };

function input(more: Partial<HomeInput>): HomeInput {
  return { projects: [], nodes: {}, isClosed: () => false, statuses: {}, activities: {}, projectOf: {}, ...more };
}

/** Agents `t-<name>` of one project, each with its status and activity. */
function scene(agents: Record<string, { activity?: AgentActivity; status?: TerminalStatus; payload?: object }>) {
  const nodes: Record<string, NodeRecord> = {};
  const statuses: Record<string, TerminalStatus> = {};
  const activities: Record<string, AgentActivity> = {};
  for (const [name, seed] of Object.entries(agents)) {
    nodes[name] = terminal("w", name, seed.payload);
    statuses[name] = seed.status ?? running;
    if (seed.activity) activities[name] = seed.activity;
  }
  return input({ projects: [project("api")], projectOf: { w: "api" }, nodes, statuses, activities });
}

it("counts the live agents as every count of the app does, the one that asks first", () => {
  const view = readHome(
    scene({
      Hulk: { activity: { activity: "working", since: 1 } },
      Thor: { activity: { activity: "waiting", since: 2 } },
      Storm: { activity: { activity: "idle", since: 3 } },
      // Reported done: no longer live, as on a tab's badge.
      Wanda: { activity: { activity: "idle", since: 4 }, payload: { lastReport: { status: "done", summary: "ok" } } },
      Rogue: { status: { state: "stopped" } },
      // A plain shell is no agent.
      Shell: { payload: { agent: "shell" } },
    }),
  );
  expect(view.live.map((a) => [a.name, a.label])).toEqual([
    ["Thor", "Waiting"],
    ["Hulk", "Working"],
    ["Storm", "Ready"],
  ]);
  expect(view.total).toEqual({ waiting: 1, working: 1, ready: 1 });
  expect(view.liveCount).toBe(3);
  expect(view.tallies.api).toEqual(view.total);
});

it("lists who waits, the longest first, then who failed, one with no time last; a wait the Decider has is not the person's", () => {
  const view = readHome(
    scene({
      Thor: { activity: { activity: "waiting", since: 200 } },
      Nehemia: { activity: { activity: "idle", since: 100 }, payload: { lastReport: { status: "failed", summary: "no" } } },
      Sif: { activity: { activity: "working", since: 50, deciding: true } },
      Loki: { activity: { activity: "idle", since: 150 }, payload: { lastReport: { status: "blocked", summary: "which?" } } },
      Elide: { status: { state: "error", message: "no CLI" } },
      // Stopped by the person: nothing left to answer.
      Rogue: { status: { state: "stopped" }, payload: { lastReport: { status: "failed", summary: "no" } } },
      // Asleep on a failure: it still needs someone.
      Gamora: { status: { state: "stopped" }, payload: { stoppedIdle: true, lastReport: { status: "failed", summary: "no" } } },
    }),
  );
  expect(view.needsYou.map((a) => [a.name, a.label])).toEqual([
    ["Loki", "Blocked"],
    ["Thor", "Waiting"],
    ["Nehemia", "Failed"],
    ["Elide", "Error"],
    ["Gamora", "Failed"],
  ]);
  expect(view.live.find((a) => a.name === "Sif")?.label).toBe("With the Decider");
});

it("leaves out a node closed for good", () => {
  const view = readHome({ ...scene({ Hulk: { activity: { activity: "working", since: 1 } } }), isClosed: (id) => id === "Hulk" });
  expect(view.live).toEqual([]);
});

it("counts by id what it cannot read, and never twice what it can", () => {
  const view = readHome({
    ...scene({ Hulk: { activity: { activity: "working", since: 1 } } }),
    // `Hulk` is read; `far-1` and `far-2` belong to canvases this run has not read.
    projects: [project("api", ["Hulk"]), project("web", ["far-1", "far-2"])],
    activities: { Hulk: { activity: "working", since: 1 }, "far-1": { activity: "waiting", since: 1 } },
  });
  expect(view.unread).toEqual([{ projectId: "web", projectName: "web", count: 2, waiting: 1 }]);
  expect(view.tallies.web).toEqual({ waiting: 1, working: 0, ready: 1 });
  expect(view.liveCount).toBe(3);
});

it("places a row by the project that counts its agent when its workspace is not mapped yet", () => {
  const view = readHome({ ...scene({ Hulk: { activity: { activity: "working", since: 1 } } }), projectOf: {}, projects: [project("api", ["Hulk"])] });
  expect(view.live[0].projectId).toBe("api");
  expect(view.live[0].projectName).toBe("api");
});

it("keeps the finishes since local midnight that reported done, the latest first", () => {
  const now = new Date(2026, 11, 20, 14, 0).getTime();
  const midnight = new Date(2026, 11, 20, 0, 0).getTime();
  const entry = (id: string, at: number, more: Partial<NotificationEntry> = {}): NotificationEntry => ({
    id,
    at,
    type: "finished",
    kind: "success",
    title: `${id} · Done`,
    read: false,
    plane: { projectId: "api", workspaceId: "w", nodeId: id, projectName: "old name", workspaceName: "w" },
    ...more,
  });
  const finishes = finishedToday(
    [entry("Wanda", midnight), entry("Storm", midnight - 1), entry("Sif", now, { kind: "plain" }), entry("Thor", now, { type: "question" }), entry("Hulk", now)],
    { Hulk: terminal("w", "Bruce") },
    [project("api")],
    now,
  );
  // The node's name where it is in memory, else the one the news was told with; the project's name as it is now.
  expect(finishes.map((f) => [f.name, f.projectName])).toEqual([
    ["Bruce", "api"],
    ["Wanda", "api"],
  ]);
});
