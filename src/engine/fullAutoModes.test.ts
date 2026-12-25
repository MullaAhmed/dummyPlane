import { beforeEach, describe, expect, it, vi } from "vitest";

const modes = vi.hoisted(() => ({ ceiling: new Map<string, string>() }));
vi.mock("@excalidraw/excalidraw", () => ({}));
vi.mock("@/ipc/fullAuto", () => ({ fullAutoScopes: vi.fn().mockResolvedValue(undefined) }));
vi.mock("./chatMode", () => ({ ceilingOf: (nodeId: string) => modes.ceiling.get(nodeId) ?? "asks" }));

import { agentActivityStore } from "@/store/agentActivity";
import { nodesStore } from "@/store/nodes";
import { forgetTold, scopes, sendChanged } from "./fullAutoModes";

const chat = (threadId: string, extra: object = {}) => ({ kind: "terminal", payload: { name: "Builder", engine: { threadId }, ...extra } });
const terminal = (extra: object) => ({ kind: "terminal", payload: { name: "Shell", ...extra } });

describe("what Rust is told for Full auto", () => {
  beforeEach(() => {
    forgetTold();
    modes.ceiling.clear();
  });

  it("a child's line is in auto only where every parent's is, and roles keep their own rules", () => {
    modes.ceiling.set("a", "auto");
    modes.ceiling.set("b", "auto");
    modes.ceiling.set("c", "auto");
    modes.ceiling.set("d", "auto");
    nodesStore.setState({
      nodes: {
        parentAsks: terminal({}),
        parentWork: terminal({ permission: "work" }),
        a: chat("thread-a", { spawnedBy: "parentAsks" }),
        b: chat("thread-b", { spawnedBy: "parentWork" }),
        c: chat("thread-c", { spawnedBy: "gone" }),
        d: chat("thread-d", { decider: true }),
        e: chat("thread-e"),
      },
    } as never);
    const { chats, lines } = scopes();
    expect(lines).toMatchObject({ parentAsks: false, parentWork: true, a: false, b: true, c: false, d: false, e: false });
    expect(chats).toEqual({ "thread-a": true, "thread-b": true, "thread-c": true, "thread-d": true, "thread-e": false });
  });

  it("the folders agents are at work in are told, and those of agents at rest are not", () => {
    nodesStore.setState({ nodes: { w: terminal({ cwd: "D:/work/p.worktrees/busy" }), r: terminal({ cwd: "D:/work/p.worktrees/done" }) } } as never);
    agentActivityStore.setState({ activities: { w: { activity: "working" }, r: { activity: "idle" } } } as never);
    expect(scopes().busy).toEqual(["D:/work/p.worktrees/busy"]);
    // And who they are, by which their scratch folders are known.
    expect(scopes().atWork.map(({ node, name }) => [node, name])).toEqual([["w", "Shell"]]);
  });

  it("are sent once per change, and again when Rust did not take them", async () => {
    nodesStore.setState({ nodes: { e: chat("thread-e") } } as never);
    const send = vi.fn().mockRejectedValueOnce(new Error("busy")).mockResolvedValue(undefined);
    expect(await sendChanged(send)).toBe(false);
    expect(await sendChanged(send)).toBe(true);
    expect(await sendChanged(send)).toBe(false);
    modes.ceiling.set("e", "auto");
    expect(await sendChanged(send)).toBe(true);
    expect(send).toHaveBeenCalledTimes(3);
  });
});
