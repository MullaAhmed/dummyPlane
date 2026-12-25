import { call } from "./invoke";

export const ping = () => call<string>("ping");

/** Whether the Claude sessions' built-in Agent/Task tool and Workflow tool are denied in favour of spawn_agent (a runtime switch: running sessions follow it). */
export const setSubagentTerminals = (on: boolean) => call<void>("set_subagent_terminals", { on });
/** "Check deletes in Codex terminals": read at each Codex terminal's start. */
export const setCodexGuard = (on: boolean) => call<void>("set_codex_guard", { on });
