import { describe, expect, it } from "vitest";
import type { TerminalPayload } from "@/nodes/types";
import type { NodeRecord } from "@/store/nodes";
import { chatStatus } from "@/engine/manage/status";
import { isTerminalRow, listedTerminal, rowOfNode, terminalRowId, terminalRowsOf } from "./terminalRows";

const agent = (extra: Partial<TerminalPayload> = {}): TerminalPayload => ({ title: "Claude · api", name: "Bruce", agent: "claude", cwd: "C:/code/example-project", shell: "pwsh", command: "", sessionId: "s1", ...extra });
const node = (payload: TerminalPayload, workspaceId = "w1") => ({ workspaceId, kind: "terminal", payload }) as unknown as NodeRecord;
const workspaces = [{ id: "w1" }] as never;
const open = () => false;

describe("the agents that run in a terminal, in the Chat view's list", () => {
  it("are every CLI agent's terminal, not a chat, one in terminal view, a plain terminal, a command, an install", () => {
    expect(listedTerminal(agent())).toBe(true);
    expect(listedTerminal(agent({ agent: "codex", sessionId: undefined }))).toBe(true);
    expect(listedTerminal(agent({ agent: "shell" }))).toBe(false);
    expect(listedTerminal(agent({ agent: "custom" }))).toBe(false);
    expect(listedTerminal(agent({ oneShot: true }))).toBe(false);
    expect(listedTerminal(agent({ engine: { threadId: "t1", model: "m" } }))).toBe(false);
    expect(listedTerminal(agent({ chatAside: { threadId: "t1", model: "m" } }))).toBe(false);
    expect(listedTerminal(undefined)).toBe(false);
  });

  it("are listed under their name, their state read from their terminal, their CLI on their card", () => {
    const nodes = { bruce: node(agent()), robin: node(agent({ name: "Robin", agent: "codex" })), dick: node(agent({ name: "Dick" })), far: node(agent({ name: "Far" }), "w2") };
    const { rows, cards } = terminalRowsOf(nodes, open, workspaces, { bruce: { state: "running" }, robin: { state: "running" } }, { bruce: { activity: "working" }, robin: { activity: "waiting" } } as never);
    expect(rows.map((row) => [row.id, row.title, chatStatus(row)])).toEqual([
      ["terminal:bruce", "Bruce", "working"],
      ["terminal:robin", "Robin", "question"],
      ["terminal:dick", "Dick", "ready"],
    ]);
    expect(cards["terminal:robin"]).toEqual({ nodeId: "robin", name: "Robin", agent: "codex" });
    // Each since its terminal said so, never the epoch.
    const since = Date.parse("2026-12-22T14:00:00.000Z");
    const timed = terminalRowsOf(nodes, open, workspaces, { bruce: { state: "running" }, robin: { state: "running" } }, { bruce: { activity: "working", since }, robin: { activity: "waiting", since } } as never).rows;
    expect([timed[0].runStartedAt, timed[1].askedAt, timed[2].runStartedAt]).toEqual(["2026-12-22T14:00:00.000Z", "2026-12-22T14:00:00.000Z", null]);
  });

  it("leave out a closed card, and keep the same row while nothing changed", () => {
    const nodes = { bruce: node(agent()) };
    expect(terminalRowsOf(nodes, () => true, workspaces, {}, {}).rows).toEqual([]);
    const once = terminalRowsOf(nodes, open, workspaces, {}, {}).rows[0];
    expect(terminalRowsOf(nodes, open, workspaces, {}, {}).rows[0]).toBe(once);
  });

  it("stand in their card's canvas group, under the agent that spawned them, a chat or a terminal", () => {
    const nodes = {
      lead: node(agent({ name: "Lead", engine: { threadId: "t-lead", model: "m" } })),
      bruce: node(agent({ spawnedBy: "lead" })),
      robin: node(agent({ name: "Robin", agent: "codex", spawnedBy: "bruce" })),
    };
    const group = { id: "dp-frame1", name: "Night shift" };
    const { rows, cards } = terminalRowsOf(nodes, open, workspaces, {}, {}, (id) => (id === "bruce" || id === "robin" ? group : null));
    expect(rows.map((row) => [row.id, row.group])).toEqual([
      ["terminal:bruce", group],
      ["terminal:robin", group],
    ]);
    expect([cards["terminal:bruce"].parent, cards["terminal:robin"].parent]).toEqual(["t-lead", "terminal:bruce"]);
  });

  it("name the row of a node by its card: a chat's thread, a terminal agent's row, none else", () => {
    const nodes = {
      chat: { workspaceId: "w1", kind: "terminal", payload: agent({ name: "Alfred", engine: { threadId: "t-alfred", model: "m" } }) } as unknown as NodeRecord,
      bruce: node(agent()),
      shell: node(agent({ agent: "shell" })),
    };
    expect([rowOfNode(nodes, "chat"), rowOfNode(nodes, "bruce"), rowOfNode(nodes, "shell"), rowOfNode(nodes, "gone"), rowOfNode(nodes, undefined)]).toEqual(["t-alfred", "terminal:bruce", undefined, undefined, undefined]);
  });

  it("have ids no engine thread has", () => {
    expect(terminalRowId("bruce")).toBe("terminal:bruce");
    expect(isTerminalRow("terminal:bruce")).toBe(true);
    expect(isTerminalRow("0b9c4b5e-6f1a-4c39-9d2e-8f6c2d1a7e10")).toBe(false);
  });
});
