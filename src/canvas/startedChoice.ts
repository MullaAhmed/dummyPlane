import { createStore, useStore, type StoreApi } from "zustand";
import type { ExtensionChoice } from "@/ipc/claudeExtensions";
import type { SubagentExtras } from "@/ipc/subagentExtras";
import { nodesStore, sessionOf } from "@/store/nodes";
import { isRunning, terminalStatusStore } from "@/store/terminalStatus";

/**
 * The extension choice a running terminal started with, noted when the edit
 * panel first changes it during that session (null: no choice). A terminal
 * that stops loses its note: whatever it starts with next is the stored choice.
 */
const startedStore = createStore<Record<string, ExtensionChoice | null>>()(() => ({}));

/** The same for a Codex terminal's lists (`extras`: its skills, plugins and MCP servers), which its launch reads too. */
const startedExtrasStore = createStore<Record<string, SubagentExtras | null>>()(() => ({}));

const NOTES: readonly StoreApi<Record<string, unknown>>[] = [startedStore, startedExtrasStore];

let watching = false;
function forgetStopped() {
  if (watching) return;
  watching = true;
  terminalStatusStore.subscribe(({ statuses }) => {
    for (const notes of NOTES) {
      const started = notes.getState();
      const kept = Object.fromEntries(Object.entries(started).filter(([id]) => statuses[id]?.state === "running"));
      if (Object.keys(kept).length !== Object.keys(started).length) notes.setState(kept, true);
    }
  });
}

/** Before the panel changes a terminal's choice: a running terminal keeps the one it started with. */
export function noteChoiceChange(nodeId: string, before: ExtensionChoice | undefined) {
  if (!isRunning(nodeId) || nodeId in startedStore.getState()) return;
  forgetStopped();
  startedStore.setState({ [nodeId]: before ?? null });
}

/** Before the panel changes a Codex terminal's lists: a running one keeps the lists it started with. */
export function noteExtrasChange(nodeId: string, before: SubagentExtras | undefined) {
  if (!isRunning(nodeId) || nodeId in startedExtrasStore.getState()) return;
  forgetStopped();
  startedExtrasStore.setState({ [nodeId]: before ?? null });
}

/** The terminal restarts now: it starts with the stored choice and lists. */
export function forgetStartedChoice(nodeId: string) {
  for (const notes of NOTES) {
    const started = notes.getState();
    if (nodeId in started) notes.setState(Object.fromEntries(Object.entries(started).filter(([id]) => id !== nodeId)), true);
  }
}

/**
 * A chat's agent runs with `choice` and `extras` now, taken with no restart (`@/engine/together/rechoose`): its note goes,
 * or, where the panel changed them again meanwhile, says what it runs with.
 */
export function nowRunsWith(nodeId: string, choice: ExtensionChoice | undefined, extras: SubagentExtras | undefined) {
  if (nodeId in startedStore.getState()) startedStore.setState({ [nodeId]: choice ?? null });
  if (nodeId in startedExtrasStore.getState()) startedExtrasStore.setState({ [nodeId]: extras ?? null });
  const session = sessionOf(nodesStore.getState().nodes[nodeId]);
  if (!startedChoiceDiffers(nodeId, session?.extensions, session?.extras)) forgetStartedChoice(nodeId);
}

/** The same choice, whatever the order of its names. */
const normal = (choice: ExtensionChoice | null | undefined) =>
  JSON.stringify([
    [...(choice?.skillsOff ?? [])].sort(),
    [...(choice?.agentsOff ?? [])].sort(),
    [...(choice?.mcpOff ?? [])].sort(),
    Object.entries(choice?.plugins ?? {}).sort(([a], [b]) => a.localeCompare(b)),
  ]);

/** The same lists, whatever the order of their names; a kind not picked is not an empty pick. */
const normalExtras = (extras: SubagentExtras | null | undefined) =>
  JSON.stringify(
    (["skills", "mcpServers", "plugins"] as const).map((kind) => {
      const names = extras?.[kind];
      return names === undefined ? null : [...names].sort();
    }),
  );

const choiceDiffers = (started: Record<string, ExtensionChoice | null>, nodeId: string, current: ExtensionChoice | undefined) =>
  nodeId in started && normal(started[nodeId]) !== normal(current);

const extrasDiffer = (started: Record<string, SubagentExtras | null>, nodeId: string, current: SubagentExtras | undefined) =>
  nodeId in started && normalExtras(started[nodeId]) !== normalExtras(current);

/** Whether the running terminal's session started with another choice or other lists than those stored now. */
export function startedChoiceDiffers(nodeId: string, choice: ExtensionChoice | undefined, extras: SubagentExtras | undefined): boolean {
  return choiceDiffers(startedStore.getState(), nodeId, choice) || extrasDiffer(startedExtrasStore.getState(), nodeId, extras);
}

/** Whether the running terminal's session started with another choice than `current`. */
export function useRestartPending(nodeId: string, current: ExtensionChoice | undefined): boolean {
  return useStore(startedStore, (s) => choiceDiffers(s, nodeId, current));
}

/** Whether the running Codex terminal's session started with other lists than `current`. */
export function useExtrasRestartPending(nodeId: string, current: SubagentExtras | undefined): boolean {
  return useStore(startedExtrasStore, (s) => extrasDiffer(s, nodeId, current));
}
