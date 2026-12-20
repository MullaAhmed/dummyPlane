import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { answerStartsWith, type StartAnswer, type StartPlace } from "@/agents/startQuestion";
import type { TerminalPayload } from "@/nodes/types";
import { nodesStore, updateSession, type NodeRecord } from "@/store/nodes";
import { terminalStatusStore } from "@/store/terminalStatus";
import { workspacesStore } from "@/store/workspaces";
import { mayRestart, restartByHand } from "./restartByHand";

vi.mock("@excalidraw/excalidraw", () => ({}));

const asked: StartPlace[] = [];
let answer: (place: StartPlace) => StartAnswer | Promise<StartAnswer>;
const agent = (over: Partial<TerminalPayload> = {}) =>
  ({ workspaceId: "w1", kind: "terminal", payload: { title: "Claude", name: "Quill", agent: "claude", cwd: "C:/example-project", shell: "default", command: "", ...over } }) as NodeRecord;

beforeEach(() => {
  asked.length = 0;
  answer = () => "start";
  answerStartsWith(async (place) => {
    asked.push(place);
    return answer(place);
  });
  workspacesStore.setState({ projectId: "p1", activeId: "w1", workspaces: [{ id: "w1", projectId: "p1" }] as never });
  nodesStore.setState({ nodes: { a: agent(), b: agent(), codex: agent({ agent: "codex" }), side: agent({ cwd: "C:/example-project.worktrees/side" }), shell: agent({ agent: "shell" }) } });
  terminalStatusStore.setState({ statuses: {}, restarts: {} });
});
afterEach(() => answerStartsWith(null));

describe("a restart by hand", () => {
  it("asks first, as a new start does, in its own folder, then starts once", async () => {
    const start = vi.fn();
    expect(await restartByHand("side", start)).toBe(true);
    expect(asked).toEqual([{ projectId: "p1", folder: "C:/example-project.worktrees/side", program: "claude" }]);
    expect(start).toHaveBeenCalledOnce();
  });

  it("starts nothing when the person gives up, and does not ask for a plain shell", async () => {
    answer = () => "cancelled";
    const start = vi.fn();
    expect(await restartByHand("a", start)).toBe(false);
    expect(start).not.toHaveBeenCalled();
    asked.length = 0;
    expect(await restartByHand("shell", start)).toBe(true);
    expect(asked).toEqual([]);
  });

  it("is one start for two presses, and none over an agent that came back meanwhile", async () => {
    const start = vi.fn(() => terminalStatusStore.getState().restart("a", 1));
    expect(await Promise.all([restartByHand("a", start), restartByHand("a", start)])).toEqual([true, false]);
    expect(start).toHaveBeenCalledOnce();
    let go!: (answer: StartAnswer) => void;
    answer = () => new Promise((resolve) => (go = resolve));
    const late = vi.fn();
    const pressed = restartByHand("b", late);
    await vi.waitFor(() => expect(go).toBeDefined());
    // Its mission's restore, or a wake, had it run while the question was open.
    terminalStatusStore.getState().set("b", { state: "running" });
    go("start");
    expect(await pressed).toBe(false);
    expect(late).not.toHaveBeenCalled();
  });

  it("restarts one that runs, and none that was closed at the question", async () => {
    terminalStatusStore.getState().set("a", { state: "running" });
    expect(await restartByHand("a", vi.fn())).toBe(true);
    answer = () => {
      nodesStore.setState({ nodes: {} });
      return "start";
    };
    expect(await restartByHand("b", vi.fn())).toBe(false);
  });
});

it("hands the start the terminal as it is after the answer, not as it was at the press", async () => {
  answer = () => {
    updateSession("a", { cwd: "C:/example-project/web", sessionId: "the-new-one" });
    return "start";
  };
  const start = vi.fn();
  await restartByHand("a", start);
  expect(start).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ cwd: "C:/example-project/web", sessionId: "the-new-one" }));
});

describe("several at once", () => {
  it("asks once for a folder and a program, and leaves stopped those of the folder where the person gave up", async () => {
    answer = ({ folder }) => (folder?.endsWith("side") ? "cancelled" : "start");
    expect([...(await mayRestart(["a", "b", "codex", "side", "shell"]))].sort()).toEqual(["a", "b", "codex", "shell"]);
    expect(asked.map(({ folder, program }) => `${program} ${folder}`)).toEqual(["claude C:/example-project", "codex C:/example-project", "claude C:/example-project.worktrees/side"]);
  });
});
