// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { toast } from "sonner";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { clearDraft, trackInput } from "@/nodes/terminal/draft";
import { launchSettingsOf } from "@/nodes/terminal/launch";
import type { FleetPayload, TerminalPayload } from "@/nodes/types";
import { agentActivityStore } from "@/store/agentActivity";
import { nodesStore, sessionOf, updateSession } from "@/store/nodes";
import { terminalStatusStore } from "@/store/terminalStatus";
import type { SessionUsage } from "@/usage/usage";
import { usageStore } from "@/usage/usageStore";
import {
  accountChange,
  cancelLaunchRestart,
  flushLaunchRestart,
  keepStartedLaunch,
  launchDiffers,
  launchEdited,
  QUIET_MS,
  resetLaunchRestarts,
  restartNow,
  SETTLE_MS,
  startsAnew,
  useAutoRestart,
  type AutoRestart,
} from "./launchRestart";
import { forgetStartedChoice, noteChoiceChange, noteExtrasChange } from "./startedChoice";

// What a restart is asked of, kept as the app has it (it resumes the conversation); here only what is asked of it.
const { restartTerminal } = vi.hoisted(() => ({ restartTerminal: vi.fn() }));
vi.mock("./folderMove", async (importOriginal) => ({ ...(await importOriginal<typeof import("./folderMove")>()), restartTerminal }));
// A change to a node is saved a moment later; the save has nowhere to go in a test.
vi.mock("@/ipc/db", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/ipc/db")>()), saveNode: vi.fn(async () => undefined) }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SESSION = "3d8f2a61-7c4e-4b19-a5d0-6e2f9c1b8a47";
const THREAD = "01a1c9a1-5e88-7920-b099-408693fc32af";
const WAITING_TOAST = { id: "launch-restart:t1" };

const claude = (patch: Partial<TerminalPayload> = {}): TerminalPayload => ({
  title: "Batman · api",
  name: "Batman",
  agent: "claude",
  cwd: "D:/work/api",
  shell: "default",
  command: "",
  sessionId: SESSION,
  ...patch,
});

/** A terminal whose process runs with `payload` as it is: its start kept the settings (`launched`). */
function run(payload: TerminalPayload, id = "t1") {
  nodesStore.setState({ nodes: { [id]: { workspaceId: "w", kind: "terminal", payload: { ...payload, launched: launchSettingsOf(payload) } } } });
  terminalStatusStore.getState().set(id, { state: "running" });
}

const payloadOf = (id = "t1") => sessionOf(nodesStore.getState().nodes[id]) as TerminalPayload;
const activity = (state: "working" | "idle" | "waiting" | undefined, id = "t1") =>
  agentActivityStore.setState({ activities: state ? { [id]: { activity: state, since: Date.now() } } : {} });
/** What the panel does for a change: stores it, then tells (`TerminalEdit`'s `setLaunch`). */
const edit = (patch: Partial<TerminalPayload>, by: "row" | "list" = "row", id = "t1") => {
  updateSession(id, patch);
  launchEdited(id, by);
};

/** What t1's Claude reported in its status line. */
const reported = (patch: Partial<SessionUsage> = {}): SessionUsage => ({
  sessionId: "s1",
  nodeId: "t1",
  model: { id: "claude-sonnet-5-5", name: "Sonnet 5.5" },
  effort: null,
  folder: null,
  costUsd: 0,
  apiMs: 0,
  wallMs: 0,
  linesAdded: 0,
  linesRemoved: 0,
  inputTokens: 1,
  outputTokens: 1,
  contextPercent: 1,
  cache: null,
  at: 1,
  ...patch,
});

beforeEach(() => {
  vi.useFakeTimers();
  restartTerminal.mockClear();
  vi.spyOn(toast, "info").mockImplementation(() => "");
  vi.spyOn(toast, "dismiss").mockImplementation(() => "");
});

afterEach(() => {
  resetLaunchRestarts();
  clearDraft("t1");
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.restoreAllMocks();
  for (const id of ["t1", "f1"]) forgetStartedChoice(id);
  nodesStore.setState({ nodes: {} });
  terminalStatusStore.setState({ statuses: {}, restarts: {} });
  agentActivityStore.setState({ activities: {} });
  usageStore.setState({ sessions: {}, launchedAt: {} });
});

it("restarts an idle agent once the panel has been quiet, and says so", () => {
  run(claude());
  activity("idle");
  edit({ model: "claude-haiku-5-5" });
  vi.advanceTimersByTime(QUIET_MS - 1);
  expect(restartTerminal).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(restartTerminal).toHaveBeenCalledTimes(1);
  expect(restartTerminal).toHaveBeenCalledWith("t1");
  expect(toast.info).toHaveBeenCalledWith("Restarting Batman with the new settings", expect.objectContaining(WAITING_TOAST));
  // Nothing waits any more: no second restart later.
  vi.advanceTimersByTime(10_000);
  expect(restartTerminal).toHaveBeenCalledTimes(1);
});

/** What a restart leaves in the app (here `restartTerminal` is a mock): a new process, started now with what is stored. */
function restarted(id = "t1") {
  updateSession(id, { launched: launchSettingsOf(payloadOf(id)) });
  usageStore.setState((s) => ({ launchedAt: { ...s.launchedAt, [id]: Date.now() } }));
}

it("leaves a Claude that started a moment ago to finish starting, then makes one restart of what changed meanwhile", () => {
  const host = document.createElement("div");
  const root = createRoot(host);
  let seen: AutoRestart | undefined;
  function Probe() {
    seen = useAutoRestart("t1");
    return null;
  }
  act(() => root.render(createElement(Probe)));
  run(claude());
  usageStore.setState({ launchedAt: { t1: Date.now() } });
  activity("idle");
  // Five seconds into its start, its model changes: the quiet passes, and it is still starting.
  vi.advanceTimersByTime(5000);
  act(() => edit({ model: "claude-haiku-5-5" }));
  act(() => void vi.advanceTimersByTime(QUIET_MS));
  expect(restartTerminal).not.toHaveBeenCalled();
  expect(seen).toBe("afterStart");
  // Said in its panel's line only: no toast, nothing to wait on but a few seconds.
  expect(toast.info).not.toHaveBeenCalled();
  // Another change meanwhile goes with the same restart.
  act(() => edit({ permission: "edits" }));
  expect(seen).toBe("afterStart");
  act(() => void vi.advanceTimersByTime(SETTLE_MS - 5000 - QUIET_MS - 1));
  expect(restartTerminal).not.toHaveBeenCalled();
  act(() => void vi.advanceTimersByTime(1));
  expect(restartTerminal).toHaveBeenCalledTimes(1);
  expect(seen).toBeUndefined();
  act(() => void vi.advanceTimersByTime(60_000));
  expect(restartTerminal).toHaveBeenCalledTimes(1);
  act(() => root.unmount());
});

it("still gives a change made at the end of the start its quiet moment", () => {
  run(claude());
  usageStore.setState({ launchedAt: { t1: Date.now() } });
  activity("idle");
  edit({ model: "claude-haiku-5-5" });
  vi.advanceTimersByTime(SETTLE_MS - 500);
  expect(restartTerminal).not.toHaveBeenCalled();
  // Half a second before it has started: the restart waits for the quiet after this change, not for the start alone.
  edit({ permission: "edits" });
  vi.advanceTimersByTime(QUIET_MS - 1);
  expect(restartTerminal).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(restartTerminal).toHaveBeenCalledTimes(1);
});

it("restarts nothing when a setting changed during the start is put back before it has started", () => {
  run(claude());
  usageStore.setState({ launchedAt: { t1: Date.now() } });
  activity("idle");
  edit({ model: "claude-haiku-5-5" });
  vi.advanceTimersByTime(QUIET_MS + 3000);
  edit({ model: undefined });
  vi.advanceTimersByTime(60_000);
  expect(restartTerminal).not.toHaveBeenCalled();
});

it("does not stop the session its own restart just started: the next change waits for that one's start", () => {
  // The three restarts in sixteen seconds of 2026-12-11: a model picked, then another, then the first again.
  run(claude());
  activity("idle");
  edit({ model: "claude-fable-5-2" });
  vi.advanceTimersByTime(QUIET_MS);
  expect(restartTerminal).toHaveBeenCalledTimes(1);
  restarted();
  vi.advanceTimersByTime(8000);
  edit({ model: "claude-opus-5-5" });
  vi.advanceTimersByTime(QUIET_MS);
  expect(restartTerminal).toHaveBeenCalledTimes(1);
  // Back to the model it runs on before it has started: nothing left to restart for.
  vi.advanceTimersByTime(4000);
  edit({ model: "claude-fable-5-2" });
  vi.advanceTimersByTime(60_000);
  expect(restartTerminal).toHaveBeenCalledTimes(1);
});

it("counts the start from its own restart for a CLI whose launch nobody dates", () => {
  run(claude({ agent: "codex", sessionId: THREAD }));
  activity("idle");
  edit({ model: "gpt-5.6-luna" });
  vi.advanceTimersByTime(QUIET_MS);
  expect(restartTerminal).toHaveBeenCalledTimes(1);
  updateSession("t1", { launched: launchSettingsOf(payloadOf()) });
  edit({ model: "gpt-5.6-sol" });
  vi.advanceTimersByTime(QUIET_MS);
  expect(restartTerminal).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(SETTLE_MS);
  expect(restartTerminal).toHaveBeenCalledTimes(2);
});

it("restarts at once on 'Restart now' whatever its start: the click is the user's", async () => {
  run(claude());
  usageStore.setState({ launchedAt: { t1: Date.now() } });
  activity("idle");
  edit({ model: "claude-haiku-5-5" });
  vi.advanceTimersByTime(QUIET_MS);
  expect(restartTerminal).not.toHaveBeenCalled();
  await restartNow("t1");
  expect(restartTerminal).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(60_000);
  expect(restartTerminal).toHaveBeenCalledTimes(1);
});

it("makes one restart of several changes in a row, the quiet counted from the last", () => {
  run(claude());
  activity("idle");
  edit({ model: "claude-haiku-5-5" });
  vi.advanceTimersByTime(1000);
  edit({ permission: "edits" });
  vi.advanceTimersByTime(1000);
  edit({ shell: "pwsh" });
  // Two seconds from the first, one second from the second, none from the last.
  vi.advanceTimersByTime(QUIET_MS - 1);
  expect(restartTerminal).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(restartTerminal).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(10_000);
  expect(restartTerminal).toHaveBeenCalledTimes(1);
});

it("restarts an agent that waits for an answer, and one with no activity read, right after the quiet", () => {
  for (const state of ["waiting", undefined] as const) {
    restartTerminal.mockClear();
    resetLaunchRestarts();
    run(claude());
    activity(state);
    edit({ model: "claude-haiku-5-5" });
    vi.advanceTimersByTime(QUIET_MS - 1);
    expect(restartTerminal, String(state)).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(restartTerminal, String(state)).toHaveBeenCalledTimes(1);
  }
});

it("waits for the agent's turn to end when it is at work, and says so", () => {
  run(claude());
  activity("working");
  edit({ model: "claude-haiku-5-5" });
  vi.advanceTimersByTime(QUIET_MS);
  expect(restartTerminal).not.toHaveBeenCalled();
  expect(toast.info).toHaveBeenCalledWith("New settings apply when Batman finishes", expect.objectContaining({ ...WAITING_TOAST, action: expect.objectContaining({ label: "Restart now" }) }));
  // Not at any time while it works.
  vi.advanceTimersByTime(60_000);
  expect(restartTerminal).not.toHaveBeenCalled();
  // Its turn ends: restarted once, and its waiting toast replaced by the restart's.
  activity("idle");
  expect(restartTerminal).toHaveBeenCalledTimes(1);
  expect(restartTerminal).toHaveBeenCalledWith("t1");
  // Replaced under the same id, never dismissed first: the restart's toast is the only word left once the panel's line goes.
  expect(toast.dismiss).not.toHaveBeenCalled();
  expect(toast.info).toHaveBeenLastCalledWith("Restarting Batman with the new settings", expect.objectContaining(WAITING_TOAST));
  activity("working");
  activity("idle");
  expect(restartTerminal).toHaveBeenCalledTimes(1);
});

it("waits while its prompt holds text the user typed and has not sent, which a restart would lose", () => {
  run(claude());
  activity("idle");
  trackInput("t1", "fix the login");
  edit({ permission: "edits" });
  vi.advanceTimersByTime(QUIET_MS);
  expect(restartTerminal).not.toHaveBeenCalled();
  expect(toast.info).toHaveBeenCalledWith("New settings apply when Batman finishes", expect.anything());
  vi.advanceTimersByTime(30_000);
  expect(restartTerminal).not.toHaveBeenCalled();
  // Sent or cleared: no store tells it, the next look does.
  clearDraft("t1");
  vi.advanceTimersByTime(3000);
  expect(restartTerminal).toHaveBeenCalledTimes(1);
});

it("does not restart an agent that left its shell as one at work", () => {
  run(claude());
  agentActivityStore.setState({ activities: { t1: { activity: "working", since: Date.now(), left: true } } });
  edit({ model: "claude-haiku-5-5" });
  vi.advanceTimersByTime(QUIET_MS);
  // `left` is not at work: it goes at once.
  expect(restartTerminal).toHaveBeenCalledTimes(1);
});

it("tells what a restart waits for: the quiet, the fold, the agent's work, then nothing", () => {
  const host = document.createElement("div");
  const root = createRoot(host);
  let seen: AutoRestart | undefined;
  function Probe() {
    seen = useAutoRestart("t1");
    return null;
  }
  act(() => root.render(createElement(Probe)));
  run(claude());
  activity("working");
  expect(seen).toBeUndefined();
  act(() => edit({ model: "claude-haiku-5-5" }));
  expect(seen).toBe("soon");
  act(() => void vi.advanceTimersByTime(QUIET_MS));
  expect(seen).toBe("afterWork");
  act(() => activity("idle"));
  expect(seen).toBeUndefined();
  expect(restartTerminal).toHaveBeenCalledTimes(1);
  // A list's change waits for the fold.
  resetLaunchRestarts();
  forgetStartedChoice("t1");
  run(claude());
  noteChoiceChange("t1", undefined);
  act(() => edit({ extensions: { skillsOff: ["commit"] } }, "list"));
  expect(seen).toBe("fold");
  act(() => root.unmount());
});

it("drops what waits when the setting is put back, in the panel or from outside it", () => {
  run(claude());
  activity("idle");
  edit({ model: "claude-haiku-5-5" });
  vi.advanceTimersByTime(500);
  edit({ model: undefined });
  vi.advanceTimersByTime(10_000);
  expect(restartTerminal).not.toHaveBeenCalled();
  expect(toast.dismiss).toHaveBeenCalledWith("launch-restart:t1");

  // Waiting for its agent's work: an undo from outside the panel (no `launchEdited`) is seen at once.
  activity("working");
  edit({ model: "claude-haiku-5-5" });
  vi.advanceTimersByTime(QUIET_MS);
  expect(toast.info).toHaveBeenCalledWith("New settings apply when Batman finishes", expect.anything());
  updateSession("t1", { model: undefined });
  activity("idle");
  vi.advanceTimersByTime(10_000);
  expect(restartTerminal).not.toHaveBeenCalled();
});

it("waits for the fold when it is a list that changed, and goes at once at the fold", () => {
  run(claude());
  activity("idle");
  noteChoiceChange("t1", undefined);
  edit({ extensions: { skillsOff: ["commit"] } }, "list");
  expect(launchDiffers("t1")).toBe(true);
  vi.advanceTimersByTime(10_000);
  expect(restartTerminal).not.toHaveBeenCalled();
  flushLaunchRestart("t1");
  expect(restartTerminal).toHaveBeenCalledTimes(1);
  expect(restartTerminal).toHaveBeenCalledWith("t1");
  vi.advanceTimersByTime(10_000);
  expect(restartTerminal).toHaveBeenCalledTimes(1);
});

it("drops a list's restart when the switch is put back", () => {
  run(claude());
  noteChoiceChange("t1", undefined);
  edit({ extensions: { skillsOff: ["commit"] } }, "list");
  edit({ extensions: { skillsOff: [] } }, "list");
  expect(launchDiffers("t1")).toBe(false);
  flushLaunchRestart("t1");
  vi.advanceTimersByTime(10_000);
  expect(restartTerminal).not.toHaveBeenCalled();
});

it("restarts a row's change after the quiet even when a list's change waits, in one restart", () => {
  run(claude());
  activity("idle");
  noteChoiceChange("t1", undefined);
  edit({ extensions: { skillsOff: ["commit"] } }, "list");
  vi.advanceTimersByTime(5000);
  expect(restartTerminal).not.toHaveBeenCalled();
  edit({ model: "claude-haiku-5-5" });
  vi.advanceTimersByTime(QUIET_MS - 1);
  expect(restartTerminal).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(restartTerminal).toHaveBeenCalledTimes(1);
  flushLaunchRestart("t1");
  vi.advanceTimersByTime(10_000);
  expect(restartTerminal).toHaveBeenCalledTimes(1);
});

it("restarts at the fold what a row's change waits for, and not a second time when its quiet would have ended", () => {
  run(claude());
  activity("idle");
  edit({ model: "claude-haiku-5-5" });
  vi.advanceTimersByTime(500);
  flushLaunchRestart("t1");
  expect(restartTerminal).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(10_000);
  expect(restartTerminal).toHaveBeenCalledTimes(1);
  // Nothing waiting: a fold restarts nothing.
  flushLaunchRestart("t1");
  expect(restartTerminal).toHaveBeenCalledTimes(1);
});

it("defers a fold's restart while the agent works, then restarts it once it is done", () => {
  run(claude());
  activity("working");
  edit({ model: "claude-haiku-5-5" });
  vi.advanceTimersByTime(500);
  flushLaunchRestart("t1");
  expect(restartTerminal).not.toHaveBeenCalled();
  expect(toast.info).toHaveBeenCalledWith("New settings apply when Batman finishes", expect.anything());
  vi.advanceTimersByTime(10_000);
  expect(restartTerminal).not.toHaveBeenCalled();
  activity("idle");
  expect(restartTerminal).toHaveBeenCalledTimes(1);
});

// What never goes by itself: the restart would lose something, or has nothing to restart for.
const MANUAL: { name: string; setup: () => void; change: Partial<TerminalPayload>; anew?: true }[] = [
  {
    name: "a stopped terminal",
    setup: () => {
      run(claude());
      terminalStatusStore.getState().set("t1", { state: "stopped" });
    },
    change: { model: "claude-haiku-5-5" },
  },
  { name: "a plain shell", setup: () => run(claude({ agent: "shell", sessionId: undefined })), change: { shell: "pwsh" } },
  { name: "a one-shot command", setup: () => run(claude({ agent: "custom", command: "npm i", sessionId: undefined, oneShot: true })), change: { command: "npm test" } },
  { name: "a folder move", setup: () => run(claude()), change: { cwd: "D:/work/web" } },
  {
    name: "a Claude running by hand in another folder",
    setup: () => {
      run(claude());
      usageStore.setState({ sessions: { s1: reported({ folder: "D:/work/wt/upload" }) } });
    },
    change: { model: "claude-haiku-5-5" },
  },
  { name: "an agent the user started by hand in its shell", setup: () => run(claude({ fromShell: true })), change: { model: "claude-haiku-5-5" } },
  {
    name: "a Claude whose status line names another conversation than the terminal's",
    setup: () => {
      run(claude());
      usageStore.setState({ sessions: { other: reported({ sessionId: "6c1f0e2a-3b4d-4e5f-8a9b-0c1d2e3f4a5b", folder: "D:/work/api" }) }, launchedAt: {} });
    },
    change: { model: "claude-haiku-5-5" },
  },
  { name: "a Claude with no conversation id", setup: () => run(claude({ sessionId: undefined })), change: { model: "claude-haiku-5-5" }, anew: true },
  { name: "another Claude account", setup: () => run(claude()), change: { accountId: "work" }, anew: true },
  { name: "a Codex with no thread yet", setup: () => run(claude({ agent: "codex", sessionId: undefined })), change: { model: "gpt-5.6-luna" }, anew: true },
];

it("restarts nothing by itself where a restart would lose something or has nothing to start with", () => {
  for (const { name, setup, change, anew } of MANUAL) {
    resetLaunchRestarts();
    restartTerminal.mockClear();
    nodesStore.setState({ nodes: {} });
    terminalStatusStore.setState({ statuses: {}, restarts: {} });
    usageStore.setState({ sessions: {}, launchedAt: {} });
    activity("idle");
    setup();
    edit(change);
    vi.advanceTimersByTime(10_000);
    flushLaunchRestart("t1");
    vi.advanceTimersByTime(10_000);
    expect(restartTerminal, name).not.toHaveBeenCalled();
    // The click is what's left: for the conversation cases, with a line that says it starts a new one.
    if (anew) expect(startsAnew(payloadOf()), name).toBe(true);
  }
});

it("restarts a Claude whose status line names its own conversation and folder", () => {
  run(claude());
  usageStore.setState({ sessions: { [SESSION]: reported({ sessionId: SESSION, folder: "D:\\Work\\API\\" }) }, launchedAt: {} });
  activity("idle");
  edit({ model: "claude-haiku-5-5" });
  vi.advanceTimersByTime(QUIET_MS);
  expect(restartTerminal).toHaveBeenCalledTimes(1);
  expect(restartTerminal).toHaveBeenCalledWith("t1");
});

it("says a restart starts a new conversation only for the cases that would, never for a shell or a custom command", () => {
  run(claude({ agent: "shell", sessionId: undefined }));
  expect(startsAnew(payloadOf())).toBe(false);
  run(claude({ agent: "custom", command: "npm run dev", sessionId: undefined }));
  expect(startsAnew(payloadOf())).toBe(false);
  run(claude());
  expect(startsAnew(payloadOf())).toBe(false);
  expect(startsAnew({ ...payloadOf(), sessionId: undefined })).toBe(true);
  expect(startsAnew({ ...payloadOf(), accountId: "work" })).toBe(true);
  run(claude({ agent: "codex", sessionId: THREAD }));
  expect(startsAnew(payloadOf())).toBe(false);
  expect(startsAnew({ ...payloadOf(), sessionId: undefined })).toBe(true);
});

it("restarts Codex, Gemini and Grok Build with a conversation as it restarts Claude: the same rule", () => {
  for (const agent of ["codex", "gemini", "grok"] as const) {
    restartTerminal.mockClear();
    resetLaunchRestarts();
    run(claude({ agent, sessionId: agent === "codex" ? THREAD : SESSION }));
    activity("idle");
    edit({ model: "gpt-5.6-luna" });
    expect(launchDiffers("t1"), agent).toBe(true);
    vi.advanceTimersByTime(QUIET_MS);
    expect(restartTerminal, agent).toHaveBeenCalledTimes(1);
    expect(restartTerminal, agent).toHaveBeenCalledWith("t1");
  }
});

it("restarts a Custom command whose command changed, never a one-shot one", () => {
  run(claude({ agent: "custom", command: "npm run dev", sessionId: undefined }));
  activity("idle");
  edit({ command: "npm run serve" });
  vi.advanceTimersByTime(QUIET_MS);
  expect(restartTerminal).toHaveBeenCalledTimes(1);
  expect(restartTerminal).toHaveBeenCalledWith("t1");
});

it("restarts a Fleet's session by the same rule, its status and activity kept under the Fleet's own id", () => {
  const session = claude({ name: "Fleet", title: "Fleet", role: "orchestrator" });
  const payload: FleetPayload = { name: "Fleet", session: { ...session, launched: launchSettingsOf(session) } };
  nodesStore.setState({ nodes: { f1: { workspaceId: "w", kind: "fleet", payload } } });
  terminalStatusStore.getState().set("f1", { state: "running" });
  activity("idle", "f1");
  updateSession("f1", { model: "claude-haiku-5-5" });
  launchEdited("f1");
  expect(launchDiffers("f1")).toBe(true);
  vi.advanceTimersByTime(QUIET_MS - 1);
  expect(restartTerminal).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(restartTerminal).toHaveBeenCalledTimes(1);
  expect(restartTerminal).toHaveBeenCalledWith("f1");
  expect(toast.info).toHaveBeenCalledWith("Restarting Fleet with the new settings", expect.objectContaining({ id: "launch-restart:f1" }));
});

it("drops the restart when the terminal stops during the quiet", () => {
  run(claude());
  activity("idle");
  edit({ model: "claude-haiku-5-5" });
  vi.advanceTimersByTime(500);
  terminalStatusStore.getState().set("t1", { state: "exited", code: 0 });
  vi.advanceTimersByTime(10_000);
  expect(restartTerminal).not.toHaveBeenCalled();
});

it("leaves alone an agent that went to work while the question stood, where only idle ones were meant", async () => {
  run(claude());
  activity("idle");
  const pressed = restartNow("t1", { ifIdle: true });
  activity("working");
  await pressed;
  expect(restartTerminal).not.toHaveBeenCalled();
});

it("restarts at once on 'Restart now', with nothing left to fire when the quiet ends", async () => {
  run(claude());
  activity("idle");
  edit({ model: "claude-haiku-5-5" });
  vi.advanceTimersByTime(500);
  await restartNow("t1");
  expect(restartTerminal).toHaveBeenCalledTimes(1);
  expect(restartTerminal).toHaveBeenCalledWith("t1");
  vi.advanceTimersByTime(10_000);
  expect(restartTerminal).toHaveBeenCalledTimes(1);
  // And a click while the agent works goes through too: the click is the answer to the wait.
  restartTerminal.mockClear();
  activity("working");
  edit({ shell: "pwsh" });
  vi.advanceTimersByTime(QUIET_MS);
  expect(restartTerminal).not.toHaveBeenCalled();
  await restartNow("t1");
  expect(restartTerminal).toHaveBeenCalledTimes(1);
  activity("idle");
  vi.advanceTimersByTime(10_000);
  expect(restartTerminal).toHaveBeenCalledTimes(1);
});

it("waits for a restart under way, and restarts what it left once another quiet has passed", () => {
  run(claude());
  activity("idle");
  edit({ model: "claude-haiku-5-5" });
  vi.advanceTimersByTime(500);
  // Another restart (a folder move's, a click's) begins: the setting is not read as it was.
  terminalStatusStore.getState().restart("t1", 1);
  vi.advanceTimersByTime(QUIET_MS);
  expect(restartTerminal).not.toHaveBeenCalled();
  vi.advanceTimersByTime(10_000);
  expect(restartTerminal).not.toHaveBeenCalled();
  // It ends with the setting still differing: one restart after another quiet period.
  terminalStatusStore.getState().restart("t1", -1);
  expect(restartTerminal).not.toHaveBeenCalled();
  vi.advanceTimersByTime(QUIET_MS);
  expect(restartTerminal).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(10_000);
  expect(restartTerminal).toHaveBeenCalledTimes(1);
});

it("is cancelled with its toast by cancelLaunchRestart", () => {
  run(claude());
  activity("idle");
  edit({ model: "claude-haiku-5-5" });
  cancelLaunchRestart("t1");
  expect(toast.dismiss).toHaveBeenCalledWith("launch-restart:t1");
  vi.advanceTimersByTime(10_000);
  expect(restartTerminal).not.toHaveBeenCalled();
});

it("keeps a running terminal's start when it has none on record, so that the first change shows", () => {
  const payload = claude();
  nodesStore.setState({ nodes: { t1: { workspaceId: "w", kind: "terminal", payload } } });
  terminalStatusStore.getState().set("t1", { state: "running" });
  activity("idle");
  // Without it, what the process started with is unknown: nothing differs, nothing restarts.
  updateSession("t1", { model: "claude-haiku-5-5" });
  launchEdited("t1");
  expect(launchDiffers("t1")).toBe(false);
  vi.advanceTimersByTime(10_000);
  expect(restartTerminal).not.toHaveBeenCalled();
  updateSession("t1", { model: undefined });

  keepStartedLaunch("t1", payload);
  expect(payloadOf().launched).toEqual(launchSettingsOf(payload));
  edit({ model: "claude-haiku-5-5" });
  expect(launchDiffers("t1")).toBe(true);
  vi.advanceTimersByTime(QUIET_MS);
  expect(restartTerminal).toHaveBeenCalledTimes(1);
});

it("leaves a stopped terminal's start, and one that has a record, as they are", () => {
  const payload = claude();
  nodesStore.setState({ nodes: { t1: { workspaceId: "w", kind: "terminal", payload } } });
  keepStartedLaunch("t1", payload);
  expect(payloadOf().launched).toBeUndefined();
  terminalStatusStore.getState().set("t1", { state: "running" });
  const earlier = { ...launchSettingsOf(payload), model: "claude-opus-5-5" };
  updateSession("t1", { launched: earlier });
  keepStartedLaunch("t1", payloadOf());
  expect(payloadOf().launched).toBe(earlier);
});

it("sets a running Claude's conversation aside when its account changes, and takes it again when the account goes back", () => {
  run(claude());
  const to = accountChange(payloadOf(), "work", true);
  expect(to.fresh).toBe(true);
  expect(to.patch.accountId).toBe("work");
  expect(to.patch.sessionId).toMatch(/^[0-9a-f-]{36}$/);
  expect(to.patch.sessionId).not.toBe(SESSION);
  expect(to.patch.launched?.sessionId).toBe(SESSION);
  updateSession("t1", to.patch);
  expect(payloadOf().launched?.sessionId).toBe(SESSION);

  const back = accountChange(payloadOf(), undefined, true);
  expect(back.fresh).toBe(false);
  expect(back.patch).toEqual({ accountId: undefined, sessionId: SESSION });
  updateSession("t1", back.patch);
  expect(payloadOf().sessionId).toBe(SESSION);
  expect(launchDiffers("t1")).toBe(false);
});

it("starts a new conversation for another account whenever the terminal does not run, with no record of a start kept", () => {
  const stopped = claude();
  const to = accountChange(stopped, "work", false);
  expect(to.fresh).toBe(true);
  expect(to.patch.sessionId).not.toBe(SESSION);
  expect(to.patch).not.toHaveProperty("launched");
  // Back to the account it had: still a new conversation, nothing of the old one is kept.
  const back = accountChange({ ...stopped, ...to.patch }, undefined, false);
  expect(back.fresh).toBe(true);
  expect(back.patch).not.toHaveProperty("launched");
  expect(back.patch.sessionId).not.toBe(SESSION);
  // Running, but with no record of its start: nothing to take up.
  const unrecorded = accountChange(stopped, "work", true);
  expect(unrecorded.fresh).toBe(true);
  expect(unrecorded.patch).not.toHaveProperty("launched");
});

it("reads a Codex terminal's lists as the same whatever their order, and a kind not picked is not an empty pick", () => {
  run(claude({ agent: "codex", sessionId: THREAD }));
  noteExtrasChange("t1", undefined);
  updateSession("t1", { extras: { skills: ["a"] } });
  expect(launchDiffers("t1")).toBe(true);
  updateSession("t1", { extras: undefined });
  expect(launchDiffers("t1")).toBe(false);
  updateSession("t1", { extras: { skills: [] } });
  expect(launchDiffers("t1")).toBe(true);

  forgetStartedChoice("t1");
  noteExtrasChange("t1", { skills: ["b", "a"], plugins: ["x"] });
  updateSession("t1", { extras: { plugins: ["x"], skills: ["a", "b"] } });
  expect(launchDiffers("t1")).toBe(false);
  updateSession("t1", { extras: { plugins: ["x"], skills: ["a"] } });
  expect(launchDiffers("t1")).toBe(true);
});

it("restarts a Codex terminal whose lists changed when the panel folds", () => {
  run(claude({ agent: "codex", sessionId: THREAD }));
  activity("idle");
  noteExtrasChange("t1", undefined);
  edit({ extras: { skills: ["a"] } }, "list");
  vi.advanceTimersByTime(10_000);
  expect(restartTerminal).not.toHaveBeenCalled();
  flushLaunchRestart("t1");
  expect(restartTerminal).toHaveBeenCalledTimes(1);
});
