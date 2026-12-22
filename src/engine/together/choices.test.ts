// @vitest-environment happy-dom
/** A chat whose choices cannot be applied: said with what is missing, and started without it when the person says. */
import { beforeAll, describe, expect, it, vi } from "vitest";
import { mockIPC } from "@tauri-apps/api/mocks";
import { nodesStore, terminalOf } from "@/store/nodes";
import { accountsStore } from "@/accounts/store";
import { chatChoices, kitShapeOf, leaveOut, refusalIn, refusals, setRefusal } from "./choices";

vi.mock("@excalidraw/excalidraw", () => ({}));

const error = new Error('engine-choices: {"missing":[{"kind":"skill","name":"review"},{"kind":"mcpServer","name":"docs"}],"why":null}');
const payload = () => terminalOf(nodesStore.getState().nodes.ada)!;

beforeAll(async () => {
  mockIPC(() => undefined);
  await nodesStore.getState().create("ada", { workspaceId: "w1", kind: "terminal", payload: { title: "Ada", name: "Ada", agent: "claude", cwd: "C:/code", shell: "default", command: "", engine: { threadId: "t", model: "m" } } });
});

describe("a choice that cannot be applied", () => {
  it("names what is missing in a sentence; what the person can do stands in the card under it", () => {
    expect(refusalIn(error)?.text).toBe('This chat was given the skill "review" and the MCP server "docs", which are not installed here.');
    expect(refusalIn('engine-choices: {"missing":[],"why":"too many choices"}')?.text).toContain("too many choices");
    expect(refusalIn(new Error("engine-failed: busy"))).toBeNull();
  });

  it("is left out from then on when the person says to start without it", async () => {
    expect(leaveOut("ada")).toBe(false);
    setRefusal("ada", refusalIn(error));
    expect(leaveOut("ada")).toBe(true);
    expect(refusals.getState().byNode.ada).toBeUndefined();
    expect(await chatChoices("ada", payload())).toEqual({ skip: ["mcpServer:docs", "skill:review"] });
  });
});

describe("what makes a chat's kit besides its choices", () => {
  const of = (more: Record<string, unknown>, kind = "terminal") => {
    nodesStore.setState({ nodes: { ...nodesStore.getState().nodes, x: { workspaceId: "w1", kind, payload: { ...payload(), ...more } } } as never });
    return kitShapeOf("x", terminalOf(nodesStore.getState().nodes.x));
  };

  it("is an agent's with nothing more for a person's chat, so that its kit keeps the name it had", () => {
    expect(of({})).toEqual({});
  });

  it("names a mission's Manager, a Fleet's session and the Decider, each with no push but the Decider", () => {
    expect(of({ role: "manager" })).toEqual({ role: "manager", noPush: true });
    expect(of({ role: "orchestrator" })).toEqual({ role: "fleet", noPush: true });
    expect(of({ decider: true })).toEqual({ role: "decider" });
  });

  it("refuses every push under a mission's permission, and carries the folders a launch is granted", () => {
    expect(of({ permission: "work", addDirs: ["C:/scratch", "c:/SCRATCH"] })).toEqual({ addDirs: ["C:/scratch"], noPush: true });
  });

  it("takes the folder of the chat's account, while that profile exists", async () => {
    accountsStore.setState({ profiles: [{ id: "p1", name: "Work", configDir: "C:/profiles/work" }] } as never);
    nodesStore.setState({ nodes: { ...nodesStore.getState().nodes, y: { workspaceId: "w1", kind: "terminal", payload: { ...payload(), accountId: "p1", engine: { threadId: "t2", model: "m" } } } } as never });
    expect(await chatChoices("y", terminalOf(nodesStore.getState().nodes.y))).toMatchObject({ configDir: "C:/profiles/work" });
    accountsStore.setState({ profiles: [] } as never);
    expect(await chatChoices("y", terminalOf(nodesStore.getState().nodes.y))).not.toHaveProperty("configDir");
  });
});
