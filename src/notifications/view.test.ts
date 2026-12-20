import { describe, expect, it } from "vitest";
import type { AgentActivity } from "@/store/agentActivity";
import type { DeciderWaitsState } from "@/store/deciderWaits";
import type { NodeRecord } from "@/store/nodes";
import type { NotificationType, ToastKind } from "./capture";
import type { NotificationEntry } from "./store";
import { sectionOf, withTheDecider } from "./view";

const entry = (type: NotificationType, kind: ToastKind, read = false, over: Partial<NotificationEntry> = {}): NotificationEntry => ({
  id: "a",
  at: 0,
  type,
  kind,
  title: "a",
  read,
  plane: { projectId: "p1", workspaceId: "w1", nodeId: "n1", projectName: "Alpha", workspaceName: null },
  ...over,
});

describe("the sections, by what the person must do", () => {
  const nobody = () => false;

  it("put an unanswered question, a failure and a blocked report not seen yet under Needs you", () => {
    expect(sectionOf(entry("question", "info"), nobody)).toBe("needs");
    expect(sectionOf(entry("finished", "error"), nobody)).toBe("needs");
    expect(sectionOf(entry("finished", "warning"), nobody)).toBe("needs");
  });

  it("put what was done and not seen under Finished: reports, a turn over, boards", () => {
    expect(sectionOf(entry("finished", "success"), nobody)).toBe("finished");
    expect(sectionOf(entry("finished", "plain"), nobody)).toBe("finished");
    expect(sectionOf(entry("board", "success"), nobody)).toBe("finished");
  });

  it("put what was read under Earlier, a failure seen included", () => {
    for (const read of [entry("finished", "error", true), entry("finished", "success", true), entry("board", "success", true), entry("question", "info", true)]) expect(sectionOf(read, nobody)).toBe("earlier");
  });

  it("keep a question read but not answered under Needs you: its agent still waits", () => {
    expect(sectionOf(entry("question", "info", true), (id) => id === "n1")).toBe("needs");
    // News that stands by itself (a preset proposed) is no question of its agent's: read is read.
    expect(sectionOf(entry("question", "info", true, { standalone: true }), () => true)).toBe("earlier");
  });
});

describe("with the Decider", () => {
  const terminal = (name: string): NodeRecord => ({ workspaceId: "w1", kind: "terminal", payload: { title: name, name, agent: "claude", cwd: "C:/x", shell: "default", command: "" } });
  const nodes = { sif: terminal("Sif"), thor: terminal("Thor"), loki: terminal("Loki"), gone: terminal("Elide") };
  const statuses = { sif: { state: "running" as const }, thor: { state: "running" as const }, loki: { state: "running" as const }, gone: { state: "stopped" as const } };
  const asks = (since: number, message?: string): AgentActivity => ({ activity: "waiting", since, ...(message ? { message } : {}) });
  const waits: DeciderWaitsState = { autonomous: { sif: true, loki: true, gone: true }, released: { loki: 5 }, turnsBack: {} };

  it("lists the waits the Decider holds, the newest first: not the person's own, nor one handed back, nor a stopped agent's", () => {
    const rows = withTheDecider(nodes, statuses, { sif: asks(2, "Which parser?"), thor: asks(3), loki: asks(5), gone: asks(9) }, waits, { w1: "p1" });
    expect(rows).toEqual([{ nodeId: "sif", name: "Sif", message: "Which parser?", since: 2, workspaceId: "w1", projectId: "p1" }]);
  });
});
