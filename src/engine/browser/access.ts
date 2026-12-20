/** Whether agents may use the browser in a project: off until the person turns it on, and kept by the engine. */
import type { EngineConnection } from "../connection";

/** Read in the engine's settings. */
export function agentBrowserAllowed(_settings: unknown, _projectId: string): boolean {
  throw new Error("agentBrowserAllowed is not written yet");
}

export function readAgentBrowser(_connection: EngineConnection, _projectId: string): Promise<boolean> {
  throw new Error("readAgentBrowser is not written yet");
}

/** Answers what the engine holds after. */
export function setAgentBrowser(_connection: EngineConnection, _projectId: string, _on: boolean): Promise<boolean> {
  throw new Error("setAgentBrowser is not written yet");
}
