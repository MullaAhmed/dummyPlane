/**
 * What the engine's thread says a chat runs on, followed onto its node: a model or a level picked in the Chat view's own
 * page is then what its card and its Edit panel say too. Only a change of the thread's is taken up, so a pick made here,
 * on the node before the engine says it, is not undone by the thread as it stood.
 */
import { engineModel, SWITCH_NAMES, switchesIn, takesSwitch, toldAs, type Switches } from "@/agents/engineModels";
import { fitEffort } from "@/agents/modelEfforts";
import { readEffort, type EffortLevel } from "@/mission/router";
import { nodesStore, sessionOf, updateSession } from "@/store/nodes";
import { pickedEarly } from "./chatSession";
import { shellStore } from "./roster";

/** The model, the effort and the switches of thread record `thread`, each only when it names one. */
export function selectionOfThread(thread: unknown): { model?: string; effort?: EffortLevel } & Switches {
  const selection = (thread as { modelSelection?: { model?: unknown; options?: unknown } } | null | undefined)?.modelSelection;
  const options = Array.isArray(selection?.options) ? (selection.options as { id?: unknown; value?: unknown }[]) : [];
  const effort = readEffort(options.find((option) => option.id === "effort")?.value as string | undefined);
  return { ...(typeof selection?.model === "string" ? { model: selection.model } : {}), ...(effort ? { effort } : {}), ...switchesIn(options) };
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
      const key = `${engine.threadId} ${said.model} ${said.effort} ${said.fast} ${said.ultracode} ${said.thinking} ${said.contextWindow}`;
      if (seen.get(nodeId) === key) continue;
      seen.set(nodeId, key);
      // Picked here and not yet told: the node's stands, and the engine hears it once the chat can talk.
      if (pickedEarly.has(nodeId)) continue;
      const next = { ...engine, ...said };
      // "opus[1m]" is told as "opus": the card keeps the name picked.
      if (said.model === toldAs(engine.model).model) next.model = engine.model;
      // The thread holds what the card's level comes to on its model: the card's is kept, for a model that takes it.
      if (said.effort && engine.effort && said.effort === fitEffort(next.model, engine.effort)) next.effort = engine.effort;
      // A model picked elsewhere with no level runs on the engine's own: the one of the model before is not the chat's.
      if (next.model !== engine.model && !said.effort) delete next.effort;
      // One its model has and the thread does not name is off; one the model lacks waits on the card for a model that has it.
      const known = engineModel(next.model);
      for (const name of SWITCH_NAMES) if (said[name] === undefined && known && takesSwitch(known, name)) delete next[name];
      if (next.model !== engine.model || next.effort !== engine.effort || SWITCH_NAMES.some((name) => next[name] !== engine[name])) updateSession(nodeId, { engine: next });
    }
  };
  const stops = [shellStore.subscribe(look), nodesStore.subscribe(look)];
  look();
  return () => stops.forEach((stop) => stop());
}
