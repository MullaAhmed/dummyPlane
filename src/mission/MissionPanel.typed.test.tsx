// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { toast } from "sonner";
import type { AgentId } from "@/ipc/pty";
import { agentPresetsStore } from "@/agentPresets/store";
import { fleetTypesMessages } from "@/fleetTypes/messages";
import { fleetTypesStore } from "@/fleetTypes/store";
import { GENERIC_SWITCHES, type FleetType } from "@/fleetTypes/types";
import { agentMessages } from "@/mcp/messages";
import { nodesStore } from "@/store/nodes";
import { workspacesStore } from "@/store/workspaces";
import { setAnswerHold } from "@/lib/answerHold";
import { notify } from "./events";
import type { MissionFlow } from "./flow";
import { holdSeat, freeSeat } from "./active";
import { settleGroups } from "./groupCommit";
import { missionMessages } from "./messages";
import { commitEnds, commitStarts } from "./sharedGroups";
import { NEW_MISSION, type Member, type Mission, type QueuedTask, type SubTask } from "./mission";
import { MissionPanel } from "./MissionPanel";
import { missionOf } from "./store";

// What a press does, not when it counts: that is unreadAnswers.test.tsx's.
setAnswerHold(0);

/**
 * The mission panel of a typed mission (docs/fleet.md, "In the mission panel", card 8a): a task's role, phase and preset,
 * what holds a waiting task, a role's lane against its width, the phases and the gate the user opens, the shared worktrees,
 * the scratch folder, budgets as targets, Max active agents set by the type. A Generic mission shows none of it.
 */

vi.mock("@excalidraw/excalidraw", () => ({}));
vi.mock("./launch", async (importOriginal) => ({ ...(await importOriginal<typeof import("./launch")>()), launchMission: vi.fn(() => Promise.resolve()) }));
vi.mock("./events", async (importOriginal) => ({ ...(await importOriginal<typeof import("./events")>()), notify: vi.fn() }));
// A gate opened moves the queue on: not this file's to run.
vi.mock("./queue", async (importOriginal) => ({ ...(await importOriginal<typeof import("./queue")>()), pumpQueue: vi.fn(() => Promise.resolve()) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() } }));
vi.mock("@/canvas/focusNode", () => ({ focusNode: vi.fn() }));
vi.mock("@tauri-apps/plugin-opener", () => ({ revealItemInDir: vi.fn(() => Promise.resolve()), openUrl: vi.fn(() => Promise.resolve()) }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const t = missionMessages;
const w = fleetTypesMessages.workflow;
const P = () => agentMessages.phases;

const audit: FleetType = {
  id: "t-audit",
  name: "Design audit",
  description: "A rendered design audit",
  playbook: "",
  roles: [
    { name: "Journey engineer", description: "", presetId: "pr-capture", level: null, maxAtOnce: 2, isolation: "own" },
    { name: "Auditor", description: "", presetId: null, level: null, maxAtOnce: null, isolation: "shared" },
  ],
  phases: [],
  switches: { ...GENERIC_SWITCHES },
  maxActive: 6,
  reportsFolder: "docs/audits/{mission}",
  scratchFolder: "",
  templateId: null,
};

let db: Map<string, unknown>;
let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  db = new Map<string, unknown>([
    ["fleetTypes.p1", { types: [audit] }],
    ["agentPresets.p1", { presets: [{ id: "pr-capture", name: "Capture engineer" }], defaultId: null, subagentDefaultId: null }],
  ]);
  vi.mocked(notify).mockClear();
  fleetTypesStore.setState({ byProject: {}, status: {} });
  agentPresetsStore.setState({ byProject: {}, status: {} });
  workspacesStore.setState({
    projectId: "p1",
    workspaces: [{ id: "w1", projectId: "p1", name: "w1", position: 0, pantheon: null, kind: "canvas", folder: null }],
    activeId: "w1",
    status: "ready",
  });
  mockIPC((cmd, args) => (cmd === "get_setting" ? (db.get((args as { key: string }).key) ?? null) : null));
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  clearMocks();
  nodesStore.setState({ nodes: {} });
  workspacesStore.setState({ projectId: null, workspaces: [], activeId: null });
});

/** The fleet "chef" of workspace w1, its mission and its type (none: Generic), shown in its panel. */
async function show(mission: Partial<Mission>, { typeId, agent }: { typeId?: string; agent?: AgentId } = {}) {
  await nodesStore.getState().create("chef", {
    workspaceId: "w1",
    kind: "fleet",
    payload: {
      name: "Chef",
      ...(typeId ? { fleetTypeId: typeId } : {}),
      mission: { ...NEW_MISSION, ...mission },
      ...(agent ? { session: { title: "Chef", name: "Chef", agent, cwd: "C:/p", shell: "default" as const, command: "" } } : {}),
    },
  });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(<MissionPanel nodeId="chef" />));
  // The project's types and presets are read on demand: their reads settle.
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

const missionNow = () => missionOf(nodesStore.getState().nodes.chef)!;
const all = (selector: string) => [...host.querySelectorAll<HTMLElement>(selector)];
const facts = () => all("[data-task-facts]").map((p) => p.textContent);
const lane = (name: string) => host.querySelector<HTMLElement>(`[data-lane="${name}"]`)!;
const planLane = (name: string) => host.querySelector<HTMLElement>(`[data-plan-lane="${name}"]`)!;
const membersIn = (name: string) => [...lane(name).querySelectorAll<HTMLElement>("[data-member]")];

/** Presses the lane's figures, which open what it holds: its other waiting tasks and what it went through. */
async function openLane(name: string) {
  const button = lane(name).querySelector<HTMLButtonElement>("[data-lane-open]");
  expect(button, `the lane "${name}" has nothing to open`).not.toBeNull();
  await act(async () => button!.click());
}

/** Takes the panel away, for a test that shows a second mission. */
async function close() {
  await act(async () => root.unmount());
  host.remove();
  nodesStore.setState({ nodes: {} });
}

const task = (title: string, extra: Partial<SubTask> = {}): SubTask => ({ title, brief: `Do ${title}`, agent: "nouveau", budgetMin: 30, ...extra });
const queued = (title: string, extra: Partial<QueuedTask> = {}): QueuedTask => ({ title, brief: `Do ${title}`, budgetMin: 30, ...extra });
const member = (name: string, taskTitle: string, extra: Partial<Member> = {}): Member => ({
  nodeId: name.toLowerCase(),
  name,
  task: taskTitle,
  budgetMin: 30,
  linked: false,
  branch: `dummyplane/x-${name.toLowerCase()}`,
  worktree: `C:/w/${name.toLowerCase()}`,
  ...extra,
});
const done = { summary: "ok", status: "termine" as const, at: 1 };

const journey = { name: "Journey engineer", maxAtOnce: 2 };
const auditor = { name: "Auditor", shared: true as const };

/** Two phases, the plan approved whole: Capture open and planned, Audit behind its gate. */
const flow = (over: Partial<MissionFlow> = {}): MissionFlow => ({
  phases: [
    { title: "Capture", gate: "Is this your app?", roles: [] },
    { title: "Audit", gate: "Which skills?", roles: [] },
  ],
  approval: "whole",
  opened: ["Capture"],
  planned: ["Capture", "Audit"],
  ...over,
});

/** A running mission whose Capture settled (its one task done and merged) and whose Audit waits at its gate. */
const atGate = (over: Partial<Mission> = {}): Partial<Mission> => ({
  state: "en_cours",
  name: "audit",
  startedAt: 0,
  manager: "boss",
  flow: flow(),
  plan: [task("Shoot", { phase: "Capture", role: journey })],
  members: [member("Hulk", "Shoot", { sentAt: 0, report: done, merged: true })],
  queue: [queued("Audit the page", { phase: "Audit", role: auditor })],
  ...over,
});

describe("a Generic mission", () => {
  it("looks as it did: no facts, phases, lanes, shared worktrees, scratch folder or gate, one line per row", async () => {
    await show({
      state: "en_cours",
      startedAt: 0,
      plan: [task("Login")],
      members: [member("Batman", "Login", { sentAt: 0 })],
      queue: [queued("API")],
    });
    for (const part of ["[data-task-facts]", "[data-phases]", "[data-lanes]", "[data-lane-width]", "[data-groups]", "[data-scratch]", "[data-mission-gate]"]) expect(host.querySelector(part)).toBeNull();
    // The team's and the queue's rows keep their single line.
    expect(host.querySelector("[data-member] > div")).toBeNull();
    expect(host.querySelector("[data-queue] li")!.children).toHaveLength(1);
  });

  it("names a task's preset, and nothing else, when the plan gave one", async () => {
    await show({ state: "plan", plan: [task("Login", { preset: { id: "pr-capture", name: "Capture engineer" } })] });
    expect(facts()).toEqual([t.typed.preset("Capture engineer")]);
  });
});

describe("a task's facts", () => {
  it("say its role, then its phase, then its preset, on the plan's rows", async () => {
    await show({ state: "plan", flow: flow({ opened: [], planned: [] }), plan: [task("Shoot", { role: journey, phase: "Audit", preset: { id: "pr-capture", name: "Capture engineer" } })] }, { typeId: "t-audit" });
    // The role is the lane's name, over what all its tasks share: said once, not again on their rows.
    expect(planLane("Journey engineer").querySelector("span")!.textContent).toBe("Journey engineer");
    expect(facts()).toEqual([[t.newAgent, w.width(2), t.typed.phase("Audit"), t.typed.preset("Capture engineer")].join(" · ")]);
    expect(all("[data-fact]").map((fact) => fact.dataset.fact)).toEqual(["lead-0", "lead-1", "phase", "preset"]);
  });

  it("say each thing once: no phase the strip shows as current, no preset named as the role", async () => {
    // Capture opens with the go-ahead: the strip says it. The preset is the role's own name.
    await show({ state: "plan", flow: flow({ opened: [], planned: [] }), plan: [task("Shoot", { role: { name: "Capture engineer" }, phase: "Capture", preset: { id: "pr-capture", name: "Capture engineer" } })] }, { typeId: "t-audit" });
    expect(facts()).toEqual([t.newAgent]);
    // The role's name stands once, as the lane's.
    expect(planLane("Capture engineer").textContent!.split("Capture engineer")).toHaveLength(2);
    expect(planLane("Capture engineer").textContent).not.toContain(t.typed.phase("Capture"));
  });

  it("keep a phase that is not the current one on a member's row, and drop the current one", async () => {
    await show({
      ...atGate(),
      plan: [task("Shoot", { phase: "Capture", role: journey }), task("Old", { phase: "Audit", role: journey })],
      members: [member("Hulk", "Shoot", { sentAt: 0 }), member("Thor", "Old", { sentAt: 0 })],
      queue: [],
    });
    // Their role is their lane's name: a row says only what sets it apart.
    const rows = membersIn("Journey engineer");
    expect(rows.map((row) => row.dataset.member)).toEqual(["Hulk", "Thor"]);
    expect(rows[0].querySelector("[data-task-facts]")).toBeNull();
    expect(rows[1].querySelector("[data-task-facts]")!.textContent).toBe(t.typed.phase("Audit"));
  });

  it("name the preset once, in the plan, and not again on a running row or a waiting one: the lane says the role, the shared worktree and the cap (audit 3 F-15)", async () => {
    const capture = { id: "pr-capture", name: "Capture engineer" };
    db.set("agentPresets.p1", { presets: [{ id: "pr-capture", name: "Capture engineer" }], defaultId: null, subagentDefaultId: null });
    await show({
      state: "en_cours",
      startedAt: 0,
      plan: [task("S1", { role: journey, preset: capture }), task("S2", { role: journey, preset: capture }), task("Page A", { role: auditor, preset: capture }), task("Page B", { role: auditor, preset: capture })],
      members: [member("Hulk", "S1"), member("Thor", "S2"), member("Ares", "Page A", { shared: true, branch: "dummyplane/x-ares" }), member("Zeus", "Page B", { shared: true, branch: "dummyplane/x-ares" })],
      queue: [queued("S3", { role: journey, preset: capture })],
    });
    expect(all("[data-lane]").map((li) => li.dataset.lane)).toEqual(["Journey engineer", "Auditor"]);
    expect(membersIn("Auditor").map((row) => row.querySelector("[data-task-facts]"))).toEqual([null, null]);
    expect(lane("Auditor").querySelector("[data-group] span")!.textContent).toBe(t.groups.name(""));
    expect(lane("Journey engineer").querySelector("[data-lane-width]")!.textContent).toBe(t.lanes.atWork(2, 2));
    await openLane("Journey engineer");
    expect(host.querySelector("[data-queued='S3']")).not.toBeNull();
    expect(host.querySelector("[data-queued='S3'] [data-task-facts]")).toBeNull();
    expect(host.textContent).not.toContain(t.typed.preset("Capture engineer"));
    // A preset that went wrong stays on the row: the person has to act on it.
    db.set("agentPresets.p1", { presets: [], defaultId: null, subagentDefaultId: null });
    await close();
    await show({ state: "en_cours", startedAt: 0, plan: [task("S1", { role: journey })], members: [], queue: [queued("S3", { role: journey, preset: { id: "pr-gone", name: "Old kit" } })] });
    expect(lane("Journey engineer").querySelector("[data-lane-shown] [data-task-facts]")!.textContent).toContain(t.typed.presetDeleted("Old kit"));
  });

  it("mark a preset deleted once the repo's presets are read without it, never before", async () => {
    db.set("agentPresets.p1", { presets: [], defaultId: null, subagentDefaultId: null });
    await show({ state: "plan", plan: [task("Shoot", { preset: { id: "pr-gone", name: "Old kit" } })] });
    expect(facts()).toEqual([t.typed.presetDeleted("Old kit")]);
  });

  it("call a preset by its planned name while the repo's presets are not read", async () => {
    // A read that never answers: the presets stay unread.
    mockIPC((cmd) => (cmd === "get_setting" ? new Promise(() => undefined) : null));
    await show({ state: "plan", plan: [task("Shoot", { preset: { id: "pr-gone", name: "Old kit" } })] });
    expect(facts()).toEqual([t.typed.preset("Old kit")]);
  });

  it("say 'no preset' for a role with a preset on a Codex team, which takes none", async () => {
    await show({ state: "plan", plan: [task("Shoot", { role: journey })] }, { typeId: "t-audit", agent: "codex" });
    expect(facts()).toEqual([[t.newAgent, w.width(2), t.typed.noPreset("Codex")].join(" · ")]);
  });

  it("say a shared worktree once, in its role's lane, whose rows are the agents in it", async () => {
    await show({
      state: "en_cours",
      startedAt: 0,
      plan: [task("Page A", { role: auditor, phase: "Audit" }), task("Page B", { role: auditor, phase: "Audit" })],
      members: [member("Ares", "Page A", { shared: true, branch: "dummyplane/x-ares" }), member("Zeus", "Page B", { shared: true, branch: "dummyplane/x-ares", worktreeOf: undefined })],
    });
    const rows = membersIn("Auditor");
    expect(rows.map((row) => row.dataset.member)).toEqual(["Ares", "Zeus"]);
    // No strip here (the mission has no flow): each row keeps its phase.
    expect(rows.map((row) => row.querySelector("[data-task-facts]")!.textContent)).toEqual([t.typed.phase("Audit"), t.typed.phase("Audit")]);
    expect([...lane("Auditor").querySelectorAll("[data-group] div > span:first-child")].map((name) => name.textContent)).toEqual([t.groups.name("Audit")]);
  });

  it("say an amendment's tasks' facts too", async () => {
    await show({
      state: "en_cours",
      startedAt: 0,
      queue: [],
      amendment: { task: "More pages", tasks: [queued("Page C", { role: auditor, phase: "Audit" })], drop: [] },
    });
    expect(host.querySelector("[data-amendment] [data-task-facts]")!.textContent).toBe(["Auditor", t.typed.phase("Audit")].join(" · "));
  });
});

describe("what holds a waiting task", () => {
  it("is its phase first: not open before the one before settles, or at its gate", async () => {
    await show({ ...atGate(), members: [member("Hulk", "Shoot", { sentAt: 0 })] });
    // The next task of a lane nobody works in stands in view, with why it has not started.
    expect(lane("Auditor").querySelector("[data-lane-shown] [data-task-facts]")!.textContent).toBe(t.hold.next.before("Capture"));
    // The tasks behind it open under the phase's heading, which says the same.
    await close();
    await show({ ...atGate(), members: [member("Hulk", "Shoot", { sentAt: 0 })], queue: ["Audit A", "Audit B"].map((title) => queued(title, { phase: "Audit", role: auditor })) });
    await openLane("Auditor");
    expect(host.querySelector("[data-queue-group] > span")!.textContent).toBe(t.hold.heading.phaseBefore("Audit", "Capture"));
  });

  it("names the gate once the phase before settled", async () => {
    await show(atGate());
    expect(lane("Auditor").querySelector("[data-lane-shown] [data-task-facts]")!.textContent).toBe(t.hold.next.gate("Audit"));
  });

  it("stands under one heading over the tasks the phase holds, their rows saying neither the phase nor the reason", async () => {
    await show({ ...atGate(), queue: ["Audit A", "Audit B", "Audit C"].map((title) => queued(title, { phase: "Audit", role: auditor })) });
    // The lane's next one says its own reason; the two behind the lane's figures open under the heading.
    expect(lane("Auditor").querySelector("[data-lane-shown] [data-task-facts]")!.textContent).toBe(t.hold.next.gate("Audit"));
    expect(host.querySelector("[data-queue-group]")).toBeNull();
    await openLane("Auditor");
    const group = host.querySelector("[data-queue-group]")!;
    // Three wait, which the lane's figures say: the heading counts none, as the first stands above it.
    expect(group.querySelector("span")!.textContent).toBe(t.hold.heading.phaseGate("Audit"));
    expect(lane("Auditor").querySelector("[data-lane-count='queued']")!.textContent).toBe(t.lanes.queued(3));
    const rows = [...group.querySelectorAll("li")];
    expect(rows).toHaveLength(2);
    for (const row of rows) expect(row.querySelector("[data-task-facts]")).toBeNull();
  });

  it("counts them in the heading on a mission with no lane", async () => {
    await show({ ...atGate(), plan: [task("Shoot", { phase: "Capture" })], queue: ["Audit A", "Audit B"].map((title) => queued(title, { phase: "Audit" })) });
    expect(host.querySelector("[data-lanes]")).toBeNull();
    expect(host.querySelector("[data-queue-group] > span")!.textContent).toBe(t.hold.heading.phaseGate("Audit", 2));
  });

  it("is its role's cap, said once on the lane with its agents at work against it", async () => {
    // Two journey engineers at work (their tasks not typed yet: their terminals are starting), a third waits.
    await show({
      state: "en_cours",
      startedAt: 0,
      plan: [task("S1", { role: journey }), task("S2", { role: journey })],
      members: [member("Hulk", "S1"), member("Thor", "S2")],
      queue: [queued("S3", { role: journey })],
    });
    expect(lane("Journey engineer").querySelector("[data-lane-width]")!.textContent).toBe(t.lanes.atWork(2, 2));
    await openLane("Journey engineer");
    expect(host.querySelector("[data-queued='S3']")).not.toBeNull();
    expect(host.querySelector("[data-queued='S3'] [data-task-facts]")).toBeNull();
  });

  it("is a shared worktree to merge when the task it waits for is done in one", async () => {
    await show({
      state: "en_cours",
      startedAt: 0,
      plan: [task("Page A", { role: auditor })],
      members: [member("Ares", "Page A", { shared: true, sentAt: 0, report: done, merged: true })],
      queue: [queued("Summary", { waitsFor: ["Page A"] })],
    });
    // No role: a one-off task, next in line.
    expect(lane("").querySelector("[data-lane-shown] [data-queued='Summary'] [data-task-facts]")!.textContent).toBe(t.hold.group("Page A"));
  });
});

describe("a role's lane against its width", () => {
  const width = () => host.querySelector("[data-lane-width]")?.textContent;

  it("counts a new agent on its way, as soon as its seat is held", async () => {
    await show({
      state: "en_cours",
      startedAt: 0,
      plan: [task("S1", { role: journey })],
      members: [member("Hulk", "S1")],
      queue: [queued("S2", { role: journey })],
    });
    expect(width()).toBe(t.lanes.atWork(1, 2));
    await act(async () => holdSeat("chef", "S2"));
    try {
      expect(width()).toBe(t.lanes.atWork(2, 2));
    } finally {
      await act(async () => freeSeat("chef", "S2"));
    }
    expect(width()).toBe(t.lanes.atWork(1, 2));
  });

  it("shows only while the mission runs, only with a capped role, and only with someone at work or a task queued", async () => {
    await show({ state: "en_cours", startedAt: 0, plan: [task("Page A", { role: auditor })], members: [member("Ares", "Page A")] });
    expect(width()).toBeUndefined();
    await close();
    await show({ state: "en_cours", startedAt: 0, plan: [task("S1", { role: journey })], members: [member("Hulk", "S1", { report: done, merged: true })] });
    expect(lane("Journey engineer")).not.toBeNull();
    expect(width()).toBeUndefined();
    await close();
    await show({ state: "terminee", startedAt: 0, endedAt: 1, plan: [task("S1", { role: journey })], members: [member("Hulk", "S1")], queue: [queued("S2", { role: journey })] });
    expect(lane("Journey engineer")).not.toBeNull();
    expect(width()).toBeUndefined();
  });
});

describe("the phases", () => {
  it("before the go-ahead: the first opens with it, and the go-ahead answers its gate", async () => {
    await show({ state: "plan", flow: flow({ opened: [], planned: [] }), plan: [task("Shoot", { phase: "Capture" })] }, { typeId: "t-audit" });
    const first = host.querySelector<HTMLElement>("[data-phase='Capture']")!;
    expect(first.textContent).toContain(t.phases.opensAtGoAhead);
    expect(first.getAttribute("aria-current")).toBe("step");
    expect(host.querySelector("[data-phases]")!.textContent).toContain(t.phases.goAheadAnswers("Is this your app?"));
  });

  it("while it runs: each phase's state as the mission tool reads it, the current one marked", async () => {
    await show(atGate());
    expect(all("[data-phase]").map((li) => [li.dataset.phase, li.dataset.state])).toEqual([
      ["Capture", "settled"],
      ["Audit", "gate"],
    ]);
    expect(host.querySelector("[data-phase='Capture']")!.getAttribute("aria-current")).toBe("step");
    expect(host.querySelector("[data-phase='Audit']")!.textContent).toContain(t.phases.state.gate);
    // A whole plan's gate is asked in the foot, not under the phases.
    expect(host.querySelector("[data-phases]")!.textContent).not.toContain(t.phases.gateByFleet);
  });

  it("say a phase open and waiting for its tasks, under approval by phase, as the current one", async () => {
    await show({ ...atGate(), flow: flow({ approval: "phase", opened: ["Capture", "Audit"], planned: ["Capture"] }), queue: [] });
    const audit = host.querySelector<HTMLElement>("[data-phase='Audit']")!;
    expect(audit.dataset.state).toBe("toPlan");
    expect(audit.getAttribute("aria-current")).toBe("step");
    expect(audit.textContent).toContain(t.phases.state.toPlan);
  });

  it("while the team forms: as before the go-ahead, which opens the first", async () => {
    await show({ state: "lancement", flow: flow({ opened: [], planned: [] }), plan: [task("Shoot", { phase: "Capture" })] });
    expect(host.querySelector("[data-phase='Capture']")!.textContent).toContain(t.phases.opensAtGoAhead);
    expect(host.querySelector("[data-phase='Capture']")!.getAttribute("aria-current")).toBe("step");
  });

  it("under approval by phase, say the Fleet asks the gate and its approval opens the phase", async () => {
    await show({ ...atGate(), flow: flow({ approval: "phase", planned: ["Capture"] }), queue: [] });
    const phases = host.querySelector("[data-phases]")!.textContent;
    expect(phases).toContain(t.phases.gate("Which skills?"));
    expect(phases).toContain(t.phases.gateByFleet);
    expect(host.querySelector("[data-mission-gate]")).toBeNull();
  });
});

describe("a whole plan's gate", () => {
  it("is asked in the foot, the status line waiting for the user", async () => {
    await show(atGate());
    const gate = host.querySelector<HTMLElement>("[data-mission-gate]")!;
    expect(gate.textContent).toContain(t.gate.title("Audit"));
    expect(gate.textContent).toContain("Which skills?");
    expect(gate.querySelector(`input[aria-label='${t.gate.answer}']`)).not.toBeNull();
    expect([...gate.querySelectorAll("button")].map((b) => b.textContent)).toEqual([t.gate.open("Audit")]);
    expect(host.querySelector("header")!.textContent).toContain(t.gate.state("Audit"));
    expect(host.querySelector("header [data-status]")!.getAttribute("data-status")).toBe("waiting");
  });

  it("opens the phase on the user's click, with their answer, recorded as theirs, the Fleet and the Manager told", async () => {
    await show(atGate());
    const input = host.querySelector<HTMLInputElement>("[data-mission-gate] input")!;
    await act(async () => {
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      set.call(input, "Accessibility and motion");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => host.querySelector<HTMLButtonElement>("[data-mission-gate] button")!.click());
    expect(missionNow().flow?.opened).toEqual(["Capture", "Audit"]);
    expect(missionNow().flow?.passed).toEqual([{ phase: "Audit", by: "user", answer: "Accessibility and motion" }]);
    expect(notify).toHaveBeenCalledWith("chef", P().lines.gateOpenedByUser("Audit", "Accessibility and motion", 1));
    expect(notify).toHaveBeenCalledWith("boss", P().lines.gateOpenedByUserManager("Audit", "Accessibility and motion", 1));
    expect(host.querySelector("[data-mission-gate]")).toBeNull();
  });

  it("keeps the keyboard in the panel once Open takes the prompt away: the foot's first control, Stop, on a click and on Enter in the field", async () => {
    await show(atGate());
    const home = () => host.querySelector("[data-mission-foot] [data-mission-actions] button");
    const nextFrames = () =>
      act(async () => {
        for (let frame = 0; frame < 2; frame++) await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
      });
    const open = host.querySelector<HTMLButtonElement>("[data-mission-gate] button")!;
    open.focus();
    expect(document.activeElement).toBe(open);
    await act(async () => open.click());
    await nextFrames();
    expect(host.querySelector("[data-mission-gate]")).toBeNull();
    expect(home()).not.toBeNull();
    expect(document.activeElement).toBe(home());
    // Enter in the answer field: the field goes with the prompt, and the keyboard with it.
    await act(async () => root.unmount());
    host.remove();
    nodesStore.setState({ nodes: {} });
    await show(atGate());
    host.querySelector<HTMLInputElement>("[data-mission-gate] input")!.focus();
    await act(async () => host.querySelector<HTMLFormElement>("[data-mission-gate] form")!.requestSubmit());
    await nextFrames();
    expect(host.querySelector("[data-mission-gate]")).toBeNull();
    expect(document.activeElement).toBe(home());
  });

  it("opens it on Enter in the answer field too, with no words of the user's", async () => {
    await show(atGate());
    await act(async () => host.querySelector<HTMLFormElement>("[data-mission-gate] form")!.requestSubmit());
    expect(missionNow().flow?.passed).toEqual([{ phase: "Audit", by: "user", answer: "" }]);
  });

  it("takes a press on a Fleet that is not the active node: it stands in the panel's node chrome", async () => {
    await show(atGate());
    expect(host.querySelector("[data-node-chrome] [data-mission-gate]")).not.toBeNull();
  });

  it("keeps the keys typed in its answer from the canvas", async () => {
    await show(atGate());
    const heard = vi.fn();
    host.addEventListener("keydown", heard);
    host.querySelector("[data-mission-gate] input")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Backspace", bubbles: true }));
    expect(heard).not.toHaveBeenCalled();
  });
});

describe("an amendment that opens a phase", () => {
  it("says so, and its button opens it", async () => {
    await show({
      ...atGate({ flow: flow({ approval: "phase", planned: ["Capture"] }), queue: [] }),
      amendment: { task: "Audit the pages", tasks: [queued("Page A", { phase: "Audit" })], drop: [], opens: "Audit" },
    });
    // The question's prompt, in the foot: its title, the phase approving it opens, then Decline and the button that opens it.
    const prompt = host.querySelector<HTMLElement>("[data-mission-foot] [data-mission-amendment]")!;
    expect(prompt.querySelector("[data-amendment-opens]")!.textContent).toBe(t.amendment.opens("Audit"));
    expect([...prompt.querySelectorAll("button")].map((b) => b.textContent)).toEqual([t.amendment.decline, t.amendment.applyOpens("Audit")]);
    // The list of changes in the body carries neither the title nor that line any more.
    const list = host.querySelector("[data-amendment]")!;
    expect(list.querySelector("[data-amendment-opens]")).toBeNull();
    expect(list.textContent).not.toContain(t.amendment.title);
    expect(host.querySelector("[data-mission-body]")!.contains(prompt)).toBe(false);
    // The mission's own row holds Stop alone.
    expect([...host.querySelectorAll("[data-mission-actions] button")].map((b) => b.textContent)).toEqual([t.stop]);
  });

  it("opens the phase on the user's click, the keyboard going to the foot's Stop once the prompt is gone", async () => {
    await show({
      ...atGate({ flow: flow({ approval: "phase", planned: ["Capture"] }), queue: [] }),
      amendment: { task: "Audit the pages", tasks: [queued("Page A", { phase: "Audit" })], drop: [], opens: "Audit" },
    });
    const apply = [...host.querySelectorAll<HTMLButtonElement>("[data-mission-amendment] button")].find((b) => b.textContent === t.amendment.applyOpens("Audit"))!;
    apply.focus();
    await act(async () => apply.click());
    await act(async () => {
      await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
    });
    expect(missionNow().flow?.opened).toEqual(["Capture", "Audit"]);
    expect(host.querySelector("[data-mission-amendment]")).toBeNull();
    expect(document.activeElement).toBe(host.querySelector("[data-mission-actions] button"));
  });
});

describe("Land", () => {
  const landing = { target: "main", branch: "dummyplane/audit", tip: "abc", commits: ["abc Audit"], count: 1, fastForward: true, at: 5 };

  it("is not offered while a phase is left", async () => {
    await show({ ...atGate(), landing });
    expect(host.querySelector("[data-mission-land]")).toBeNull();
  });

  it("is offered once the last phase is under way", async () => {
    await show({ ...atGate({ flow: flow({ opened: ["Capture", "Audit"] }), queue: [] }), landing });
    expect(host.querySelector("[data-mission-land]")).not.toBeNull();
  });
});

describe("budgets", () => {
  it("take no status colour while they are within limits, the wait colour past 80 %, and a mark and the word past the budget (audit 3 F-18)", async () => {
    for (const [now, tone, color, text] of [
      [5, "ok", "var(--dp-text-2)", t.spent(5, 30)],
      [27, "late", "var(--dp-wait)", t.spent(27, 30)],
      [45, "over", "var(--dp-danger)", t.spentOver(45, 30)],
    ] as const) {
      vi.useFakeTimers({ now: now * 60_000, toFake: ["Date"] });
      try {
        await show({ state: "en_cours", startedAt: 0, overnight: true, budgetMin: 600, members: [member("Hulk", "Shoot", { sentAt: 0 })] });
        const time = host.querySelector<HTMLElement>("[data-member] [data-budget]")!;
        expect([time.dataset.budget, time.style.color, time.textContent]).toEqual([tone, color, text]);
        expect(time.querySelector("svg") !== null).toBe(tone === "over");
      } finally {
        vi.useRealTimers();
      }
      await act(async () => root.unmount());
      host.remove();
      nodesStore.setState({ nodes: {} });
    }
    await show({ state: "redaction" });
  });
  it("that are only targets read 'target' in the quiet ink, even past them", async () => {
    vi.useFakeTimers({ now: 45 * 60_000, toFake: ["Date"] });
    try {
      await show({ state: "en_cours", startedAt: 0, flow: { phases: [], approval: "whole", targets: true, opened: [], planned: [] }, members: [member("Hulk", "Shoot", { sentAt: 0 })] });
      const time = [...host.querySelectorAll<HTMLElement>("[data-member] span")].find((span) => span.textContent === t.spentTarget(45, 30))!;
      expect(time.style.color).toBe("var(--dp-text-2)");
    } finally {
      vi.useRealTimers();
    }
  });

  it("keep a night's red past them", async () => {
    vi.useFakeTimers({ now: 45 * 60_000, toFake: ["Date"] });
    try {
      await show({ state: "en_cours", startedAt: 0, overnight: true, budgetMin: 600, members: [member("Hulk", "Shoot", { sentAt: 0 })] });
      const time = [...host.querySelectorAll<HTMLElement>("[data-member] span")].find((span) => span.textContent === t.spentOver(45, 30))!;
      expect(time.style.color).toBe("var(--dp-danger)");
      // Over budget says so beyond the colour: a mark and the word.
      expect(time.querySelector("svg")).not.toBeNull();
      expect(time.textContent).toBe("45 / 30 min over");
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("the shared worktrees", () => {
  const shared = (over: Partial<Mission> = {}): Partial<Mission> => ({
    state: "en_cours",
    startedAt: 0,
    folders: { reports: "docs/audits/x" },
    plan: [task("Page A", { role: auditor, phase: "Audit" }), task("Page B", { role: auditor, phase: "Audit" })],
    members: [member("Ares", "Page A", { shared: true, sentAt: 0, report: done, merged: true }), member("Zeus", "Page B", { shared: true, branch: "dummyplane/x-ares" })],
    ...over,
  });
  const row = () => host.querySelector<HTMLElement>("[data-group]")!;

  it("name each group's phase in its role's lane, its agents the lane's rows, and what it waits for", async () => {
    await show(shared());
    expect(lane("Auditor").contains(row())).toBe(true);
    expect(row().querySelector("span")!.textContent).toBe(t.groups.name("Audit"));
    expect(membersIn("Auditor").map((li) => li.dataset.member)).toEqual(["Ares", "Zeus"]);
    expect(row().querySelector("[data-group-state]")!.textContent).toBe(t.groups.waits(t.groups.atWork("Zeus")));
  });

  it("name the agents of each group where the lane has more than one", async () => {
    await show(
      shared({
        plan: [task("Page A", { role: auditor, phase: "Audit" }), task("Page B", { role: auditor, phase: "Audit" }), task("Page C", { role: auditor, phase: "Fix" })],
        members: [member("Ares", "Page A", { shared: true }), member("Zeus", "Page B", { shared: true, branch: "dummyplane/x-ares" }), member("Hera", "Page C", { shared: true })],
      }),
    );
    expect(all("[data-group]").map((group) => [...group.querySelector("div")!.children].slice(0, 2).map((cell) => cell.textContent))).toEqual([
      [t.groups.name("Audit"), "Ares, Zeus"],
      [t.groups.name("Fix"), "Hera"],
    ]);
  });

  it("never say a done member merged before its group is", async () => {
    await show(shared());
    expect(host.querySelector("[data-member='Ares'] [data-report]")!.textContent).toBe(t.report.termine);
  });

  it("say a committed group merging, then merged, with its sha", async () => {
    await show(shared({ groups: [{ branch: "dummyplane/x-ares", commit: "abc1234" }] }));
    expect(row().querySelector("[data-group-state]")!.textContent).toBe(t.groups.committed("abc1234"));
  });

  it("say a merged group merged, among what its lane went through, and its members merged", async () => {
    await show(shared({ groups: [{ branch: "dummyplane/x-ares", commit: "", merged: true }] }));
    // In: nothing left to say of it at a glance.
    expect(row()).toBeNull();
    await openLane("Auditor");
    expect(lane("Auditor").querySelector("[data-lane-list='earlier'] [data-group] [data-group-state]")!.textContent).toBe(t.groups.mergedEmpty);
    expect(row().textContent).toContain("Ares, Zeus");
    expect(host.querySelector("[data-member='Ares'] [data-report]")!.textContent).toBe(`${t.report.termine}${t.merged}`);
  });

  it("say a conflicted merge with its files, and the files written outside the reports folder", async () => {
    await show(shared({ groups: [{ branch: "dummyplane/x-ares", commit: "abc1234", conflictAt: 9, conflicts: ["docs/a.md"], outside: ["src/x.ts"] }] }));
    expect(row().querySelector("[data-group-state]")!.textContent).toBe(t.groups.conflict);
    expect(row().textContent).toContain(t.groups.conflictFiles("docs/a.md"));
    expect(row().textContent).toContain(t.groups.outside("docs/audits/x", "src/x.ts"));
  });

  it("say a group committing as soon as its commit starts, with no change to the mission", async () => {
    await show(shared());
    await act(async () => commitStarts("C:/w/ares"));
    try {
      expect(row().querySelector("[data-group-state]")!.textContent).toBe(t.groups.committing);
    } finally {
      await act(async () => commitEnds("C:/w/ares"));
    }
    expect(row().querySelector("[data-group-state]")!.textContent).toBe(t.groups.waits(t.groups.atWork("Zeus")));
  });

  it("say a group ready to commit once nothing holds it", async () => {
    await show(shared({ members: [member("Ares", "Page A", { shared: true, sentAt: 0, report: done }), member("Zeus", "Page B", { shared: true, sentAt: 0, report: done, branch: "dummyplane/x-ares" })] }));
    expect(row().querySelector("[data-group-state]")!.textContent).toBe(t.groups.due);
  });

  it("say a commit that failed, in the danger tone, the Manager's merge taking it again", async () => {
    mockIPC((cmd) => (cmd === "mission_commit_shared" ? Promise.reject(new Error("index.lock exists")) : null));
    const both = { shared: true as const, sentAt: 0, report: done, worktree: "C:/w/stuck-commit", branch: "dummyplane/x-stuck-commit" };
    await show(shared({ slug: "x", worktree: "C:/w/mission", members: [member("Ares", "Page A", both), member("Zeus", "Page B", both)] }));
    await act(async () => {
      await settleGroups("chef", { tell: false });
    });
    const state = row().querySelector<HTMLElement>("[data-group-state]")!;
    expect(state.textContent).toBe(t.groups.commitFailed);
    expect(state.className).toContain("text-dp-danger");
  });

  it("say a merge that failed once its group was committed", async () => {
    mockIPC((cmd) => (cmd === "mission_merge" ? Promise.reject(new Error("could not lock")) : null));
    const both = { shared: true as const, sentAt: 0, report: done, worktree: "C:/w/stuck-merge", branch: "dummyplane/x-stuck-merge" };
    await show(
      shared({
        slug: "x",
        worktree: "C:/w/mission",
        groups: [{ branch: "dummyplane/x-stuck-merge", commit: "abc1234" }],
        members: [member("Ares", "Page A", both), member("Zeus", "Page B", both)],
      }),
    );
    await act(async () => {
      await settleGroups("chef", { tell: false });
    });
    expect(row().querySelector("[data-group-state]")!.textContent).toBe(t.groups.mergeFailed);
  });

  it("say a finished mission's group never committed, as the clean-up keeps it", async () => {
    await show(shared({ state: "terminee", endedAt: 1 }));
    expect(row().querySelector("[data-group-state]")!.textContent).toBe(t.sharedUncommitted("Ares, Zeus"));
  });
});

describe("the scratch folder", () => {
  it("shows its path once the go-ahead made it, and Show selects it in the file manager", async () => {
    await show({ state: "en_cours", startedAt: 0, folders: { scratch: "C:/tmp/dummyplane/p1/design-audit/x" } });
    const line = host.querySelector<HTMLElement>("[data-scratch]")!;
    expect(line.textContent).toContain("C:/tmp/dummyplane/p1/design-audit/x");
    await act(async () => line.querySelector("button")!.click());
    expect(revealItemInDir).toHaveBeenCalledWith("C:/tmp/dummyplane/p1/design-audit/x");
  });

  it("says why when the folder cannot be shown", async () => {
    vi.mocked(revealItemInDir).mockRejectedValueOnce(new Error("The system cannot find the path specified"));
    await show({ state: "en_cours", startedAt: 0, folders: { scratch: "C:/gone" } });
    await act(async () => host.querySelector<HTMLButtonElement>("[data-scratch] button")!.click());
    expect(toast.error).toHaveBeenCalledWith(t.scratch.showFailed, expect.anything());
  });

  it("is absent without one", async () => {
    await show({ state: "en_cours", startedAt: 0, folders: { reports: "docs" } });
    expect(host.querySelector("[data-scratch]")).toBeNull();
  });
});

describe("Max active agents", () => {
  const summary = () => host.querySelector("[aria-expanded]")!.textContent;

  it("reads 'set by the type' while it is the type's, from the plan on", async () => {
    await show({ state: "plan", maxAgents: 6, plan: [task("Shoot")] }, { typeId: "t-audit" });
    expect(summary()).toContain(t.setByType);
  });

  it("reads nothing more once the user changed it, nor before the plan", async () => {
    await show({ state: "plan", maxAgents: 3, plan: [task("Shoot")] }, { typeId: "t-audit" });
    expect(summary()).not.toContain(t.setByType);
  });
});

it("never asks the gate on a Generic mission's panel, whose foot is as it was", async () => {
  await show({ state: "en_cours", startedAt: 0, members: [] });
  expect(host.querySelector("[data-mission-gate]")).toBeNull();
  expect(host.querySelector("header")!.textContent).toContain(t.state.en_cours);
});
