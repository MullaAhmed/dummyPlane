// @vitest-environment happy-dom
/** A chat whose choices cannot be applied: said with what is missing, and started without it when the person says. */
import { beforeAll, describe, expect, it, vi } from "vitest";
import { mockIPC } from "@tauri-apps/api/mocks";
import { nodesStore, terminalOf } from "@/store/nodes";
import { chatChoices, leaveOut, refusalIn, refusals, setRefusal } from "./choices";

vi.mock("@excalidraw/excalidraw", () => ({}));

const error = new Error('engine-choices: {"missing":[{"kind":"skill","name":"review"},{"kind":"mcpServer","name":"docs"}],"why":null}');
const payload = () => terminalOf(nodesStore.getState().nodes.ada)!;

beforeAll(async () => {
  mockIPC(() => undefined);
  await nodesStore.getState().create("ada", { workspaceId: "w1", kind: "terminal", payload: { title: "Ada", name: "Ada", agent: "claude", cwd: "C:/code", shell: "default", command: "", engine: { threadId: "t", model: "m" } } });
});

describe("a choice that cannot be applied", () => {
  it("names what is missing in a sentence, with what the person can do", () => {
    expect(refusalIn(error)?.text).toBe('This chat was given the skill "review" and the MCP server "docs", which are not installed here. Choose its skills, servers and plugins again, or start it without them.');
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
