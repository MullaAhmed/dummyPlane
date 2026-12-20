// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createElement, act } from "react";
import { createRoot } from "react-dom/client";
import { answerStartsWith, type StartAnswer, type StartPlace } from "@/agents/startQuestion";
import { restartNow } from "@/canvas/launchRestart";
import { nodesStore } from "@/store/nodes";
import { terminalStatusStore } from "@/store/terminalStatus";
import { workspacesStore } from "@/store/workspaces";
import { accountsStore } from "@/accounts/store";
import { notePluginChange, resetStaleAgents, restartIdle, useStaleAgents } from "./pluginRestart";

vi.mock("@excalidraw/excalidraw", () => ({}));
const { free } = vi.hoisted(() => ({ free: new Set<string>() }));
vi.mock("@/canvas/launchRestart", () => ({ canRestartNow: (id: string) => free.has(id), restartNow: vi.fn() }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const terminal = (agent: string, workspaceId = "w1", accountId?: string) => ({ kind: "terminal", workspaceId, payload: { agent, title: agent, cwd: "D:/repo", accountId } });
const HERE = { cli: "claude", projectId: "p1" } as const;
const running = (id: string) => terminalStatusStore.getState().set(id, { state: "running" } as never);

/** What the page's hook reads now. */
async function seen(): Promise<ReturnType<typeof useStaleAgents>> {
  let read: ReturnType<typeof useStaleAgents> = { all: [], idle: [] };
  const root = createRoot(document.createElement("div"));
  const Probe = () => ((read = useStaleAgents("claude")), null);
  await act(async () => root.render(createElement(Probe)));
  await act(async () => root.unmount());
  return read;
}

beforeEach(() => {
  resetStaleAgents();
  free.clear();
  vi.mocked(restartNow).mockClear();
  workspacesStore.setState({ workspaces: [{ id: "w1" }] as never });
  accountsStore.setState({ profiles: [{ id: "work", name: "Work", configDir: "D:/claude-work" }] });
  nodesStore.setState({ nodes: { a: terminal("claude"), b: terminal("claude"), c: terminal("codex"), d: terminal("claude") } as never });
  for (const id of ["a", "b", "c"]) running(id);
  terminalStatusStore.getState().set("d", { state: "stopped" });
});

describe("the agents a plugin change has not reached", () => {
  it("are those of that CLI running when it was made, the idle ones apart", async () => {
    free.add("a");
    notePluginChange(HERE, false);
    expect(await seen()).toEqual({ all: ["a", "b"], idle: ["a"] });
  });

  it("are the open project's alone when only it changed, another project's too when every one did", async () => {
    nodesStore.setState({ nodes: { a: terminal("claude"), b: terminal("claude", "w-other") } as never });
    notePluginChange(HERE, true);
    expect((await seen()).all).toEqual(["a"]);
    notePluginChange(HERE, false);
    expect((await seen()).all).toEqual(["a", "b"]);
  });

  it("are those of the account whose plugins changed", async () => {
    nodesStore.setState({ nodes: { a: terminal("claude"), b: terminal("claude", "w1", "work") } as never });
    notePluginChange({ ...HERE, configDir: "D:/claude-work" }, false);
    expect((await seen()).all).toEqual(["b"]);
  });

  it("restart only when they lose nothing by it: one at work is left alone", async () => {
    free.add("a");
    await restartIdle(["a", "b"]);
    expect(vi.mocked(restartNow).mock.calls).toEqual([["a", { ifIdle: true, asked: true }]]);
  });

  it("are asked about once for a folder, however many they are, and stay as they are when the person gives up", async () => {
    workspacesStore.setState({ workspaces: [{ id: "w1", projectId: "p1" }] as never });
    nodesStore.setState({ nodes: Object.fromEntries(["a", "b", "c", "d", "e"].map((id) => [id, terminal("claude")])) as never });
    for (const id of ["a", "b", "c", "d", "e"]) free.add(id);
    const asked = vi.fn((_place: StartPlace) => Promise.resolve<StartAnswer>("start"));
    answerStartsWith(asked);
    try {
      await restartIdle(["a", "b", "c", "d", "e"]);
      expect(asked).toHaveBeenCalledExactlyOnceWith({ projectId: "p1", folder: "D:/repo", program: "claude" });
      expect(restartNow).toHaveBeenCalledTimes(5);
      vi.mocked(restartNow).mockClear();
      asked.mockResolvedValue("cancelled");
      await restartIdle(["a", "b", "c", "d", "e"]);
      expect(asked).toHaveBeenCalledTimes(2);
      expect(restartNow).not.toHaveBeenCalled();
    } finally {
      answerStartsWith(null);
    }
  });

  it("are no longer counted once they stopped: the next start reads the plugins", async () => {
    notePluginChange(HERE, false);
    terminalStatusStore.getState().set("a", { state: "stopped" });
    expect((await seen()).all).toEqual(["b"]);
  });
});
