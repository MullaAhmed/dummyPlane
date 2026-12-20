import { describe, expect, it, vi } from "vitest";
import { readSource } from "@/theme/cssBlocks";
import type { EngineConnection } from "../connection";
import { agentBrowserAllowed, BROWSER_MARKER, BROWSER_USER_MARKER, readAgentBrowser, setAgentBrowser } from "./access";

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

  it("is kept by the engine, and answered as the engine then has it", async () => {
    const settings = { enableAgentBrowserAccess: false, projectAgentBrowserAccessOverrides: {} as Record<string, boolean> };
    const call = vi.fn(async (tag: string, payload: unknown) => {
      if (tag === "server.updateSettings") Object.assign(settings.projectAgentBrowserAccessOverrides, (payload as { patch: { projectAgentBrowserAccessOverrides: Record<string, boolean> } }).patch.projectAgentBrowserAccessOverrides);
      return settings;
    });
    const connection = { call } as unknown as EngineConnection;
    expect(await readAgentBrowser(connection, "p")).toBe(false);
    expect(await setAgentBrowser(connection, "p", true)).toBe(true);
    expect(call).toHaveBeenCalledWith("server.updateSettings", { patch: { projectAgentBrowserAccessOverrides: { p: true } } });
    expect(call.mock.calls.at(-1)?.[0]).toBe("server.getSettings");
    expect(await setAgentBrowser(connection, "p", false)).toBe(false);
  });
});

it("reads the same markers the Rust browser guard writes", () => {
  const guard = readSource("../src-tauri/src/agents/browser_guard.rs");
  expect(guard).toContain(`pub const BROWSER_MARKER: &str = "${BROWSER_MARKER}";`);
  expect(guard).toContain(`pub const BROWSER_USER_MARKER: &str = "${BROWSER_USER_MARKER}";`);
});
