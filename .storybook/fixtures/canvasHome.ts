/*
 * What the home screen's stories answer as: the CLIs found on this PC, and Git.
 */
import { AGENT_IDS } from "@/ipc/pty";
import { exampleDiagnostics } from "./shell";
import type { IpcAnswers } from "../mocks/ipc";

const found = (...ids: string[]) => AGENT_IDS.map((id) => ({ id, available: id === "shell" || id === "custom" || ids.includes(id) }));

/** Claude Code and Codex installed, Git there. */
export const homeMachine: IpcAnswers = {
  list_agents: found("claude", "codex"),
  diagnostics: exampleDiagnostics(),
};

/** No coding agent, no Git. */
export const noCli: IpcAnswers = {
  list_agents: found(),
  diagnostics: exampleDiagnostics({ git: null, gitBash: null }),
};
