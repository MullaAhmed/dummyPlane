/** Whether agents may use the browser in a project: off until the person turns it on, and kept by the engine. */
import { engineBrowserProjects } from "@/ipc/browser";
import type { EngineConnection } from "../connection";
import { firstShell } from "../engine";
import { applyShellItem, emptyShell } from "../shell";
import type { EngineSupervisor } from "../supervisor";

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

/**
 * Tells the browser guard the folders of the projects the browser is on in. When they cannot be read it is told of none:
 * it refuses rather than keep what may no longer be so.
 */
export async function tellBrowserGuard(connection: EngineConnection): Promise<void> {
  let on: string[] = [];
  try {
    const [settings, list] = await Promise.all([connection.call("server.getSettings", {}), firstShell(connection)]);
    on = Object.values(applyShellItem(emptyShell, list).projects)
      .filter((project) => agentBrowserAllowed(settings, project.id))
      .map((project) => project.workspaceRoot);
  } finally {
    await engineBrowserProjects(on);
  }
}

/** At each connection to the engine, from now on. */
export function followBrowserSwitch(supervisor: EngineSupervisor): () => void {
  let told: EngineConnection | null = null;
  const tell = () => {
    const connection = supervisor.connection;
    if (!connection || connection === told) return;
    told = connection;
    tellBrowserGuard(connection).catch((error: unknown) => {
      told = null;
      console.warn("the browser guard was not told where the browser is on", error);
    });
  };
  tell();
  return supervisor.onChange(tell);
}

/** Answers what the engine holds after. A chat gets or loses the browser tools when its agent session next starts. */
export async function setAgentBrowser(connection: EngineConnection, projectId: string, on: boolean): Promise<boolean> {
  await connection.call("server.updateSettings", { patch: { projectAgentBrowserAccessOverrides: { [projectId]: on } } });
  await tellBrowserGuard(connection);
  return readAgentBrowser(connection, projectId);
}
