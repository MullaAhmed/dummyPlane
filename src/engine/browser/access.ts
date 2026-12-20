/** Whether agents may use the browser in a project: off until the person turns it on, and kept by the engine. */
import type { EngineConnection } from "../connection";

/** What an ask about a site of the browser starts with (`src-tauri/src/agents/browser_guard.rs`, the same texts). */
export const BROWSER_MARKER = "[dummyPlane-browser]";
/** What an ask only the person may say yes to starts with: a file, a profile, a script, an unknown tab or call. */
export const BROWSER_USER_MARKER = "[dummyPlane-browser-yours]";

interface Settings {
  enableAgentBrowserAccess?: unknown;
  projectSettingsOverrides?: Record<string, { enableAgentBrowserAccess?: unknown } | undefined>;
  projectAgentBrowserAccessOverrides?: Record<string, unknown>;
}

/** Read in the engine's settings: the project's own choice, else the one for every project. */
export function agentBrowserAllowed(settings: unknown, projectId: string): boolean {
  const read = (typeof settings === "object" && settings !== null ? settings : {}) as Settings;
  const own = read.projectSettingsOverrides?.[projectId]?.enableAgentBrowserAccess ?? read.projectAgentBrowserAccessOverrides?.[projectId];
  return (own ?? read.enableAgentBrowserAccess) === true;
}

export async function readAgentBrowser(connection: EngineConnection, projectId: string): Promise<boolean> {
  return agentBrowserAllowed(await connection.call("server.getSettings", {}), projectId);
}

/** Answers what the engine holds after. A chat gets or loses the browser tools when its agent session next starts. */
export async function setAgentBrowser(connection: EngineConnection, projectId: string, on: boolean): Promise<boolean> {
  await connection.call("server.updateSettings", { patch: { projectAgentBrowserAccessOverrides: { [projectId]: on } } });
  return readAgentBrowser(connection, projectId);
}
