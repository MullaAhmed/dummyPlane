/**
 * What the engine's thread says a chat runs on, followed onto its node: a model or a level picked in the Chat view's own
 * page is then what its card and its Edit panel say too. Only a change of the thread's is taken up, so a pick made here,
 * on the node before the engine says it, is not undone by the thread as it stood.
 */
import { readEffort, type EffortLevel } from "@/mission/router";
import { nodesStore, sessionOf, updateSession } from "@/store/nodes";
import { pickedEarly } from "./chatSession";
import { shellStore } from "./roster";

/** The model and effort of thread record `thread`, each only when it names one. */
export function selectionOfThread(thread: unknown): { model?: string; effort?: EffortLevel } {
  const selection = (thread as { modelSelection?: { model?: unknown; options?: unknown } } | null | undefined)?.modelSelection;
  const options = Array.isArray(selection?.options) ? (selection.options as { id?: unknown; value?: unknown }[]) : [];
  const effort = readEffort(options.find((option) => option.id === "effort")?.value as string | undefined);
  return { ...(typeof selection?.model === "string" ? { model: selection.model } : {}), ...(effort ? { effort } : {}) };
}

export function followThreadSelections(): () => void {
  /** By node, the thread's selection as last taken up. */
  const seen = new Map<string, string>();
  const look = () => {
    const { records } = shellStore.getState().shell;
    for (const [nodeId, node] of Object.entries(nodesStore.getState().nodes)) {
      const engine = sessionOf(node)?.engine;
      if (!engine || !records[engine.threadId]) continue;
      const said = selectionOfThread(records[engine.threadId]);
      const key = `${engine.threadId} ${said.model} ${said.effort}`;
      if (seen.get(nodeId) === key) continue;
      seen.set(nodeId, key);
      // Picked here and not yet told: the node's stands, and the engine hears it once the chat can talk.
      if (pickedEarly.has(nodeId)) continue;
      const next = { ...engine, ...said };
      if (next.model !== engine.model || next.effort !== engine.effort) updateSession(nodeId, { engine: next });
    }
  };
  const stops = [shellStore.subscribe(look), nodesStore.subscribe(look)];
  look();
  return () => stops.forEach((stop) => stop());
}
