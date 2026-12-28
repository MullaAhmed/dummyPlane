import { useEffect, useState } from "react";
import { agentModels } from "@/ipc/agentModels";
import type { AgentId } from "@/ipc/pty";
import { errorText } from "@/lib/format";
import { noteModels, type ModelsRead } from "@/agents/modelEfforts";
import { useProxyModels } from "@/modelProxy/models";

export type { ModelsRead };

/** A Tauri command's refusal arrives as `{ kind, message }`, not as an Error. */
const refusal = (error: unknown): string => {
  if (typeof error === "object" && error !== null && "message" in error) return String((error as { message: unknown }).message);
  return errorText(error);
};

/**
 * The models `agent`'s own CLI offers in `cwd` (`agentModels`), read once the panel shows them (`wanted`) and again when
 * the folder or the person's model proxy changes. An answer for another folder is dropped.
 */
export function useAgentModels(agent: AgentId, cwd: string, wanted: boolean): ModelsRead {
  const revision = useProxyModels((state) => state.revision);
  const token = `${agent}\n${cwd}\n${revision}`;
  const [result, setResult] = useState<{ token: string; read: ModelsRead } | null>(null);
  useEffect(() => {
    if (!wanted) return;
    let live = true;
    const settle = (read: ModelsRead) => {
      // Kept for the launch, which sends the effort only while this panel's row would show it.
      noteModels(agent, cwd, read);
      if (live) setResult({ token, read });
    };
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
