/*
 * What the canvas, Fleet, menu, home, studio, review, git, widget and loops stories stand on, beside the shared fixtures:
 * the example missions of a Fleet and the node that carries one.
 */
import type { HandOffRecord, Member, Mission, PastTask, QueuedTask, Report, SubTask } from "@/mission/mission";
import { agentActivityStore } from "@/store/agentActivity";
import { nodesStore } from "@/store/nodes";
import { terminalStatusStore } from "@/store/terminalStatus";
import { canvasStore } from "@/canvas/canvasStore";
import type { AgentSeed } from "./agents";
import { EXAMPLE_FOLDER, LONG_TEXT, WORKSPACE_ID } from "./names";

export const FLEET_ID = "f-1";

const MIN = 60_000;
/** A moment `minutes` ago, read when a story asks for it (the clocks of the panel count from now). */
export const ago = (minutes: number) => Date.now() - minutes * MIN;

export const task = (title: string, extra: Partial<SubTask> = {}): SubTask => ({ title, brief: `Do: ${title.toLowerCase()}. Run the tests, then commit.`, agent: "nouveau", budgetMin: 30, ...extra });

export const queued = (title: string, extra: Partial<QueuedTask> = {}): QueuedTask => ({ title, brief: `Do: ${title.toLowerCase()}.`, budgetMin: 30, ...extra });

export const report = (summary: string, status: Report["status"] = "termine"): Report => ({ summary, status, at: ago(4) });

export const member = (name: string, title: string, extra: Partial<Member> = {}): Member => ({
  nodeId: `t-${name.toLowerCase()}`,
  name,
  task: title,
  budgetMin: 30,
  linked: false,
  branch: `dummyplane/sign-in-${name.toLowerCase()}`,
  worktree: `${EXAMPLE_FOLDER}.worktrees/sign-in-${name.toLowerCase()}`,
  sentAt: ago(12),
  ...extra,
});

export const past = (title: string, extra: Partial<PastTask> = {}): PastTask => ({ task: title, status: "termine", summary: "Done; 12 tests pass.", merged: true, spentMin: 9, budgetMin: 30, branch: "dummyplane/sign-in", ...extra });

export const handOff = (from: string, to: string, extra: Partial<HandOffRecord> = {}): HandOffRecord => ({ from, to, why: "needs a page for the error states", at: ago(6), ...extra });

const api = { lane: "api" };
const ui = { lane: "ui" };
const docs = { lane: "docs" };

/** The plan of the sign-in mission, three lanes. */
export const PLAN: SubTask[] = [
  task("Email and password endpoints", { ...api, level: "moyen" }),
  task("Session cookie", { ...api, level: "moyen", waitsFor: ["Email and password endpoints"] }),
  task("Sign-in page", { ...ui, level: "moyen" }),
  task("Errors on the page", { ...ui, level: "faible", budgetMin: 20, waitsFor: ["Sign-in page"] }),
  task("Document the sign-in", { ...docs, level: "faible", budgetMin: 15 }),
];

const NAME = "Sign-in rework";
const GOAL = "Rework the sign-in: email and password, a session cookie, the page and its errors, and an end-to-end test.";

/** A mission's fields over the empty one (saved as a Fleet's payload, read as the app reads it). */
export function mission(patch: Partial<Mission> = {}): Mission {
  return { state: "redaction", maxAgents: 4, members: [], ...patch };
}

/** No goal yet: the panel asks for it. */
export const noGoal = () => mission();

/** The plan waits for the go-ahead. */
export const planned = (patch: Partial<Mission> = {}) => mission({ state: "plan", name: NAME, task: GOAL, plan: PLAN, ...patch });

/** At work, by lane: one lane done and in, one under way, one with a blocked agent, two tasks waiting. */
export const running = (patch: Partial<Mission> = {}) =>
  mission({
    state: "en_cours",
    name: NAME,
    task: GOAL,
    plan: PLAN,
    startedAt: ago(34),
    project: EXAMPLE_FOLDER,
    slug: "sign-in",
    branch: "dummyplane/sign-in",
    worktree: `${EXAMPLE_FOLDER}.worktrees/sign-in`,
    base: "main",
    members: [
      member("Hulk", "Session cookie", { ...api, model: "claude-opus-5-5", past: [past("Email and password endpoints")] }),
      member("Thor", "Sign-in page", { ...ui, model: "claude-sonnet-5-5", budgetMin: 30, sentAt: ago(26) }),
      member("Storm", "Document the sign-in", { ...docs, model: "claude-haiku-5-5", budgetMin: 15, sentAt: ago(14), report: report("Sign-in documented in docs/sign-in.md."), merged: true }),
    ],
    queue: [queued("Errors on the page", { ...ui, level: "faible", budgetMin: 20, waitsFor: ["Sign-in page"] }), queued("End-to-end test", { ...api, level: "moyen" })],
    ...patch,
  });

/** The terminals of `running`'s agents, so their dots, activity and "show" buttons have something to read. */
export const RUNNING_AGENTS: AgentSeed[] = [
  { id: "t-hulk", name: "Hulk", state: "working", minutes: 7, payload: { model: "claude-opus-5-5", steps: [{ title: "Read the auth code", state: "fait" }, { title: "Set the cookie", state: "en_cours" }, { title: "Run the tests", state: "a_venir" }] } },
  { id: "t-thor", name: "Thor", state: "waiting", minutes: 2, message: "Keep the old form, or replace it?" },
  { id: "t-storm", name: "Storm", state: "done", minutes: 3 },
];

/** The same terminals once their work is done. */
export const DONE_AGENTS: AgentSeed[] = [
  { id: "t-hulk", name: "Hulk", state: "done", payload: { model: "claude-opus-5-5" } },
  { id: "t-thor", name: "Thor", state: "done" },
  { id: "t-storm", name: "Storm", state: "done" },
];

/** A blocked report: the foot asks the person. */
export const blocked = () =>
  running({
    members: [
      member("Hulk", "Session cookie", { ...api, report: report("Which secret signs the session cookie? The repo has none, and I may not invent one.", "bloque") }),
      member("Thor", "Sign-in page", { ...ui, sentAt: ago(26) }),
    ],
    queue: [],
  });

export const BLOCKED_AGENTS: AgentSeed[] = [
  { id: "t-hulk", name: "Hulk", state: "blocked", summary: "Which secret signs the session cookie?" },
  { id: "t-thor", name: "Thor", state: "working", minutes: 12 },
];

/** No lane: one-off tasks, one row each. */
export const laneless = () =>
  running({
    plan: [task("Fix the redirect"), task("Fix the typo"), task("Update the lock file"), task("Remove the dead flag")],
    members: [
      member("Hulk", "Fix the redirect"),
      member("Thor", "Fix the typo", { sentAt: ago(40), budgetMin: 10 }),
      member("Storm", "Update the lock file", { report: report("The build fails on the new version.", "echec") }),
    ],
    queue: [queued("Remove the dead flag")],
  });

/** Hand-offs: a task handed on in view, one handed on the most times a task may be. */
export const handedOn = () =>
  running({
    plan: [task("Sign-in page", ui), task("Token endpoint", api)],
    members: [
      member("Hulk", "Token endpoint", { ...api, abandoned: true, handedOff: { to: "ui", why: "needs a page first", at: ago(5) } }),
      member("Thor", "Sign-in page", ui),
    ],
    queue: [
      queued("Token endpoint", { ...ui, handoffs: [handOff("Hulk", "ui", { own: true })] }),
      queued("Error page", { ...ui, handoffs: [handOff("Thor", "api"), handOff("Hulk", "ui"), handOff("Thor", "api")] }),
    ],
  });

/** A finished mission, one failed task, a summary. */
export const finished = (patch: Partial<Mission> = {}) =>
  running({
    state: "terminee",
    endedAt: ago(2),
    members: [
      member("Hulk", "Session cookie", { ...api, report: report("Cookie set on sign-in, cleared on sign-out."), merged: true, past: [past("Email and password endpoints")] }),
      member("Thor", "Sign-in page", { ...ui, report: report("Page and errors in; 12 tests pass."), merged: true }),
      member("Storm", "Document the sign-in", { ...docs, report: report("Sign-in documented."), merged: true }),
    ],
    queue: [queued("End-to-end test", { ...api })],
    summary: "**Sign-in reworked.** Endpoints, cookie and page are in; the end-to-end test was not started.",
    ...patch,
  });

/** A changes proposal from the Fleet while the mission runs. */
export const amended = () =>
  running({
    amendment: {
      task: "Also remember the signed-in user for 30 days, and drop the old docs task.",
      tasks: [queued("Remember me for 30 days", { ...api, level: "faible", budgetMin: 20 }), queued("End-to-end test", { ...api, level: "moyen", budgetMin: 45 })],
      drop: ["Errors on the page"],
    },
  });

/** `land`'s question: the finished mission's commits onto main. */
export const landing = () =>
  finished({
    landing: {
      target: "main",
      branch: "dummyplane/sign-in",
      tip: "a1b2c3d",
      commits: ["a1b2c3d feat(auth): session cookie", "9f8e7d6 feat(auth): sign-in page", "1c2d3e4 docs: sign-in"],
      count: 7,
      fastForward: false,
      at: ago(1),
    },
  });

/** A plan whose phases wait at a gate. */
export const gated = (patch: Partial<Mission> = {}) =>
  running({
    flow: {
      phases: [
        { title: "Explore", gate: "", roles: [] },
        { title: "Build", gate: "Is the design right? Say what to change.", roles: [] },
        { title: "Review", gate: "Ready to review?", roles: [] },
      ],
      approval: "whole",
      opened: ["Explore"],
      planned: ["Explore", "Build", "Review"],
    },
    plan: [task("Read the auth code", { phase: "Explore" }), task("Build the endpoints", { phase: "Build" }), task("Review the change", { phase: "Review" })],
    members: [member("Hulk", "Read the auth code", { report: report("Auth code mapped; the plan stands."), merged: true })],
    queue: [queued("Build the endpoints", { phase: "Build" }), queued("Review the change", { phase: "Review" })],
    ...patch,
  });

/** An overnight run, at its morning report. */
export const overnight = (patch: Partial<Mission> = {}) =>
  finished({
    overnight: true,
    budgetMin: 480,
    startedAt: ago(470),
    endedAt: ago(5),
    handChecks: ["Sign in with a real account on the staging site.", "Read the migration before it runs."],
    ...patch,
  });

/** A night as set, before the plan. */
export const nightSet = () =>
  planned({ overnight: true, budgetMin: 480, maxAgents: 6, permission: "edits", autoLaunch: false, tickets: { kind: "github", label: "night" } });

/** Long names everywhere: what cuts and what wraps. */
export const longNames = () =>
  running({
    name: LONG_TEXT,
    branch: "dummyplane/rework-the-sign-in-flow-end-to-end-with-its-tests",
    plan: [task(LONG_TEXT, { lane: "Accessibility and motion review of the whole sign-in flow" }), task("Short", api)],
    members: [member("Hulk", LONG_TEXT, { lane: "Accessibility and motion review of the whole sign-in flow", model: "claude-opus-5-5" })],
    queue: [queued(`${LONG_TEXT}, again`, api)],
  });

/** The Fleet node, its CLI and the mission it carries, on the canvas on screen. */
export function seedFleet(value: Mission | undefined, options: { id?: string; name?: string; agent?: "claude" | "codex"; status?: "running" | "error" | "starting"; activity?: "idle" | "working" } = {}) {
  const id = options.id ?? FLEET_ID;
  const agent = options.agent ?? "claude";
  const name = options.name ?? "Fleet";
  nodesStore.setState((s) => ({
    nodes: {
      ...s.nodes,
      [id]: {
        workspaceId: WORKSPACE_ID,
        kind: "fleet",
        payload: {
          name,
          ...(value ? { mission: value } : {}),
          session: { title: name, name, agent, cwd: EXAMPLE_FOLDER, shell: "default", command: "" },
        },
      },
    },
  }));
  const status = options.status ?? "running";
  terminalStatusStore.setState((s) => ({ statuses: { ...s.statuses, [id]: status === "error" ? { state: "error", message: "The CLI could not start." } : { state: status } } }));
  agentActivityStore.setState((s) => ({ activities: { ...s.activities, [id]: { activity: options.activity ?? "idle", since: ago(3) } } }));
  canvasStore.setState((s) => ({ nodeIds: s.nodeIds.includes(id) ? s.nodeIds : [...s.nodeIds, id] }));
}

/** A Kanban board on the canvas, handed to the Fleet ("Plan with the fleet") when `handed`. */
export function seedBoard(id: string, title: string, handed = false) {
  nodesStore.setState((s) => ({
    nodes: {
      ...s.nodes,
      [id]: {
        workspaceId: WORKSPACE_ID,
        kind: "kanban",
        payload: { title, columns: [{ id: "todo", title: "To do", cardIds: [] }], cards: {}, ...(handed ? { orchestrator: { nodeId: FLEET_ID, columnId: "todo" } } : {}) },
      },
    },
  }));
}
