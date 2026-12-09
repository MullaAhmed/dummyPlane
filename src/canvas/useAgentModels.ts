import { useEffect, useState } from "react";
import { agentModels, type ModelChoice } from "@/ipc/agentModels";
import type { AgentId } from "@/ipc/pty";
import { errorText } from "@/lib/format";

/**
 * The models a CLI offers, as the edit panel reads them: on their way, refused with one line, here, or none listed (an
 * answer with no model in it names nothing to choose: the panel takes a typed name, as for a CLI that lists none).
 */
export type ModelsRead = { state: "loading" } | { state: "error"; message: string } | { state: "none" } | { state: "ready"; models: ModelChoice[] };

/** A Tauri command's refusal arrives as `{ kind, message }`, not as an Error. */
const refusal = (error: unknown): string => {
  if (typeof error === "object" && error !== null && "message" in error) return String((error as { message: unknown }).message);
  return errorText(error);
};

/**
 * The models `agent`'s own CLI offers in `cwd` (`agentModels`), read once the panel shows them (`wanted`) and again when
 * the folder changes. An answer for another folder is dropped.
 */
export function useAgentModels(agent: AgentId, cwd: string, wanted: boolean): ModelsRead {
  const token = `${agent}\n${cwd}`;
  const [result, setResult] = useState<{ token: string; read: ModelsRead } | null>(null);
  useEffect(() => {
    if (!wanted) return;
    let live = true;
    const settle = (read: ModelsRead) => live && setResult({ token, read });
    agentModels(agent, cwd).then(
      (models) => settle(Array.isArray(models) && models.length > 0 ? { state: "ready", models } : { state: "none" }),
      (error: unknown) => settle({ state: "error", message: refusal(error) }),
    );
    return () => {
      live = false;
    };
  }, [wanted, token, agent, cwd]);
  return wanted && result?.token === token ? result.read : { state: "loading" };
}
