import { describe, expect, it, vi } from "vitest";
import type { EngineConnection } from "../connection";
import type { EngineSupervisor } from "../supervisor";
import { agentBrowserAllowed, followBrowserSwitch, readAgentBrowser, setAgentBrowser, tellBrowserGuard } from "./access";

const told = vi.hoisted(() => vi.fn(async (_folders: string[]) => {}));
vi.mock("@/ipc/browser", () => ({ engineBrowserProjects: told }));

/** An engine with two projects: its settings, and the list its shell stream gives first. */
function engine(settings: { enableAgentBrowserAccess: boolean; projectAgentBrowserAccessOverrides: Record<string, boolean> }) {
  const call = vi.fn(async (tag: string, payload: unknown) => {
    if (tag === "server.updateSettings") Object.assign(settings.projectAgentBrowserAccessOverrides, (payload as { patch: { projectAgentBrowserAccessOverrides: Record<string, boolean> } }).patch.projectAgentBrowserAccessOverrides);
    return settings;
  });
  const stream = (_tag: string, _payload: unknown, onValue: (value: unknown) => void) => {
    const projects = [{ id: "p", workspaceRoot: "D:/work/p" }, { id: "q", workspaceRoot: "D:/work/q" }];
    queueMicrotask(() => onValue({ kind: "snapshot", snapshot: { snapshotSequence: 1, projects, threads: [] } }));
    return { done: new Promise<void>(() => {}), cancel: () => {} };
  };
  return { call, connection: { closed: false, call, stream } as unknown as EngineConnection };
}

describe("letting agents use the browser in a project", () => {
  it("is off until the person turns it on there", () => {
    expect(agentBrowserAllowed({ enableAgentBrowserAccess: false }, "p")).toBe(false);
    expect(agentBrowserAllowed({}, "p")).toBe(false);
    expect(agentBrowserAllowed(null, "p")).toBe(false);
    expect(agentBrowserAllowed({ enableAgentBrowserAccess: false, projectSettingsOverrides: { p: { enableAgentBrowserAccess: true } } }, "p")).toBe(true);
    expect(agentBrowserAllowed({ enableAgentBrowserAccess: false, projectAgentBrowserAccessOverrides: { p: true } }, "p")).toBe(true);
    expect(agentBrowserAllowed({ enableAgentBrowserAccess: false, projectSettingsOverrides: { other: { enableAgentBrowserAccess: true } } }, "p")).toBe(false);
    // A project's own "off" holds though agents may elsewhere.
    expect(agentBrowserAllowed({ enableAgentBrowserAccess: true, projectSettingsOverrides: { p: { enableAgentBrowserAccess: false } } }, "p")).toBe(false);
  });

  it("is kept by the engine, told to the guard, and answered as the engine then has it", async () => {
    const { call, connection } = engine({ enableAgentBrowserAccess: false, projectAgentBrowserAccessOverrides: {} });
    expect(await readAgentBrowser(connection, "p")).toBe(false);
    expect(await setAgentBrowser(connection, "p", true)).toBe(true);
    expect(call).toHaveBeenCalledWith("server.updateSettings", { patch: { projectAgentBrowserAccessOverrides: { p: true } } });
    expect(told).toHaveBeenLastCalledWith(["D:/work/p"]);
    expect(await setAgentBrowser(connection, "p", false)).toBe(false);
    expect(told).toHaveBeenLastCalledWith([]);
  });

  it("is told at each connection, and as off when it cannot be read", async () => {
    const { connection } = engine({ enableAgentBrowserAccess: true, projectAgentBrowserAccessOverrides: { q: false } });
    let changed = () => {};
    const supervisor = { connection: null as EngineConnection | null, onChange: (listener: () => void) => ((changed = listener), () => {}) };
    told.mockClear();
    followBrowserSwitch(supervisor as unknown as EngineSupervisor);
    expect(told).not.toHaveBeenCalled();
    supervisor.connection = connection;
    changed();
    changed();
    await vi.waitFor(() => expect(told).toHaveBeenCalledWith(["D:/work/p"]));
    expect(told).toHaveBeenCalledTimes(1);
    const broken = { ...connection, call: async () => Promise.reject(new Error("gone")) } as unknown as EngineConnection;
    await expect(tellBrowserGuard(broken)).rejects.toThrow("gone");
    expect(told).toHaveBeenLastCalledWith([]);
  });
});
