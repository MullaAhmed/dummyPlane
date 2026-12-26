import { toast } from "sonner";
import { installPresetPlugin, canInstallPlugin } from "@/agentPresets/installPlugin";
import { freeName } from "@/agentPresets/presetLists";
import { propose } from "@/agentPresets/proposals";
import { showProposal } from "@/agentPresets/presetsIntentStore";
import { presetErrorText } from "@/agentPresets/save";
import { agentPresetsStore, PresetError } from "@/agentPresets/store";
import { showFleetType } from "@/fleetTypes/fleetTypesIntentStore";
import { freeTypeName } from "@/fleetTypes/rosterEdit";
import { fleetTypesStore } from "@/fleetTypes/store";
import type { FleetRole } from "@/fleetTypes/types";
import { messages } from "@/i18n";
import { logError, toastError } from "@/lib/errorToast";
import { aboutOf, factNamed, nameFrom, sameText } from "@/memory/facts";
import { memoryInstructions, memoryLearned, memoryRemoveFact, memoryWriteFact, memoryWriteInstructions, type Fact, type FactFields } from "@/memory/ipc";
import { memoryChanged } from "@/memory/memoryStore";
import { notify } from "@/mission/events";
import { suggestMessages } from "@/mcp/suggestMessages";
import { nodesStore, sessionOf } from "@/store/nodes";
import { isRunning } from "@/store/terminalStatus";
import { sameKit } from "./fingerprint";
import { suggestionsMessages } from "./messages";
import { openNewSkill } from "./skillsAdapter";
import { decideMemoryItem, decideSuggestion, endFollowUp, loadSuggestions, refreshWaiting, restoreSuggestion, suggestionsStore } from "./store";
import type { FleetTypeDraft, MemoryItem, PresetDraft, Suggestion } from "./types";

/**
 * The user's answers in the Suggestions inbox (docs/design/suggestions.md). Accept opens the right editor pre-filled: a
 * preset becomes a preset proposal shown in Settings › Agent presets, a fleet type is added and shown in Settings ›
 * Fleets (with an Undo), a skill opens Settings › Skills filled in (and counts as accepted once it is saved there, not
 * before), a plugin opens its install terminal. A memory edit
 * applies at once through the memory's files, each checked against the version it was suggested from, with an Undo.
 * Dismiss keeps the fingerprint: never suggested again. An agent that suggested hears the answer while it runs.
 */

const t = () => messages(suggestionsMessages);

type Undo = () => Promise<void>;

function find(projectId: string, id: string): Suggestion | undefined {
  return suggestionsStore.getState().byProject[projectId]?.items.find((s) => s.id === id);
}

/** Types a line into the suggesting agent's terminal, while it runs: a closed or stopped one hears nothing. */
function tellAgent(suggestion: Suggestion, line: string) {
  if (!suggestion.agentId) return;
  const record = nodesStore.getState().nodes[suggestion.agentId];
  if (!sessionOf(record) || !isRunning(suggestion.agentId)) return;
  notify(suggestion.agentId, line);
}

/** A toast with an Undo that runs `undo` (which says why it could not, by throwing). */
function withUndo(text: string, undo: Undo | undefined) {
  toast.success(text, undo ? { action: { label: t().undo, onClick: () => void undo().catch((error: unknown) => toastError(t().undoFailed, { error })) } } : undefined);
}

// ---------------------------------------------------------------- whole suggestions

/** The preset draft proposed as the agent's preset proposals are, under a free name; the proposal's id, or null past their cap. */
async function proposePreset(projectId: string, suggestion: Suggestion, draft: PresetDraft): Promise<string | null> {
  await agentPresetsStore.getState().load(projectId);
  const name = freeName(draft.name.trim() || t().detector.presetName(""), agentPresetsStore.getState().list(projectId));
  const outcome = propose({
    projectId,
    agentId: suggestion.agentId ?? "",
    agentName: suggestion.by || "dummyPlane",
    kind: "create",
    presetName: name,
    change: { name, agent: draft.agent, skills: draft.skills, plugins: draft.plugins, mcpServers: draft.mcpServers, instructions: draft.instructions },
    reason: suggestion.why,
    sources: [],
  });
  return "tooMany" in outcome ? null : outcome.proposal.id;
}

/** The fleet type added from a draft: a role's preset is one of the project's with its kit, else none. Its id. */
async function addFleetType(projectId: string, draft: FleetTypeDraft): Promise<string> {
  await Promise.all([fleetTypesStore.getState().load(projectId), agentPresetsStore.getState().load(projectId)]);
  const presets = agentPresetsStore.getState().list(projectId);
  const roles: FleetRole[] = draft.roles.map((role) => ({
    name: role.name,
    description: role.description,
    presetId: presets.find((p) => sameKit(p, role) && (role.skills.length + role.plugins.length + role.mcpServers.length > 0))?.id ?? null,
    level: role.level,
    maxAtOnce: role.maxAtOnce,
    isolation: "own",
  }));
  const names = new Set(roles.map((r) => r.name.toLowerCase()));
  const type = await fleetTypesStore.getState().create(projectId, {
    name: freeTypeName(draft.name, fleetTypesStore.getState().list(projectId)),
    description: draft.description,
    playbook: draft.playbook,
    roles,
    phases: draft.phases.map((phase) => ({ title: phase.title, goal: phase.goal, roles: phase.roles.filter((r) => names.has(r.toLowerCase())), gate: "" })),
  });
  return type.id;
}

/**
 * The skill an accepted suggestion filled in was saved: only now is the suggestion answered. `taken` is the suggestion as
 * it stood when the editor was opened on it, so that the facts asked about are those the skill was drafted from. One
 * answered meanwhile (dismissed, or saved before) stays as it is.
 */
async function skillSaved(projectId: string, taken: Suggestion & { draft: { kind: "skill" } }) {
  await loadSuggestions(projectId);
  if (find(projectId, taken.id)?.status !== "new") return;
  await refreshWaiting(projectId, taken);
  await decideSuggestion(projectId, taken.id, "accepted", taken.draft.facts?.length ? "facts" : undefined);
  tellAgent(taken, messages(suggestMessages).told.accepted(taken.title));
}

/** Accept, for every kind but memory (whose edits are applied one by one or all: `acceptAllMemory`). */
export async function acceptSuggestion(projectId: string, id: string): Promise<void> {
  await loadSuggestions(projectId);
  const suggestion = find(projectId, id);
  if (!suggestion || suggestion.status !== "new") return;
  const a = t().accept;
  const draft = suggestion.draft;
  switch (draft.kind) {
    case "preset": {
      let proposalId: string | null;
      try {
        proposalId = await proposePreset(projectId, suggestion, draft);
      } catch (error) {
        if (error instanceof PresetError) {
          // The store's refusal in its words; its code goes to the log alone.
          logError(a.presetFailed, error);
          toastError(a.presetFailed, { next: presetErrorText(error) });
        } else toastError(a.presetFailed, { error });
        return;
      }
      if (proposalId === null) {
        toastError(a.presetFailed, { next: a.presetTooMany });
        return;
      }
      await decideSuggestion(projectId, id, "accepted");
      // The agent hears the user's answer to the proposal itself, when they apply or decline it there.
      showProposal(projectId, proposalId);
      return;
    }
    case "fleetType": {
      let typeId: string;
      try {
        typeId = await addFleetType(projectId, draft);
      } catch (error) {
        toastError(a.fleetTypeFailed, { error });
        return;
      }
      await decideSuggestion(projectId, id, "accepted");
      tellAgent(suggestion, messages(suggestMessages).told.accepted(suggestion.title));
      const made = fleetTypesStore.getState().get(projectId, typeId);
      withUndo(a.fleetType(made?.name ?? draft.name), async () => {
        const now = fleetTypesStore.getState().get(projectId, typeId);
        if (!now) throw new Error(a.undoGone);
        if (made && JSON.stringify(now) !== JSON.stringify(made)) throw new Error(a.undoChangedSince);
        await fleetTypesStore.getState().remove(projectId, typeId);
        await restoreSuggestion(projectId, suggestion);
      });
      showFleetType(projectId, typeId);
      return;
    }
    case "skill": {
      // Nothing is answered here: Cancel, another skill kept, Settings or the app closed all leave it waiting.
      openNewSkill(projectId, { name: draft.name, description: draft.description, body: draft.body }, () => void skillSaved(projectId, { ...suggestion, draft }));
      return;
    }
    case "plugin": {
      // An id from an agent, maybe read in a transcript: only one the install path takes reaches a terminal, verbatim.
      if (!canInstallPlugin(draft.plugin)) {
        toastError(a.pluginRefused, { next: a.pluginRefusedWhy(draft.plugin) });
        return;
      }
      const nodeId = await installPresetPlugin(draft.plugin);
      if (!nodeId) return;
      await decideSuggestion(projectId, id, "accepted");
      tellAgent(suggestion, messages(suggestMessages).told.accepted(suggestion.title));
      return;
    }
    case "memory":
      await acceptAllMemory(projectId, id);
      return;
  }
}

/** Dismiss: out of the inbox, never suggested again; an Undo brings it back. */
export async function dismissSuggestion(projectId: string, id: string): Promise<void> {
  const before = find(projectId, id);
  const suggestion = await decideSuggestion(projectId, id, "dismissed");
  if (!suggestion) return;
  tellAgent(suggestion, messages(suggestMessages).told.dismissed(suggestion.title));
  withUndo(t().dismissed, async () => void (await restoreSuggestion(projectId, before ?? suggestion)));
}

// ---------------------------------------------------------------- memory edits

/** Who a fact written on the user's Accept is by: the agent that suggested it, else dummyPlane. */
const byOf = (suggestion: Suggestion) => suggestion.by || "dummyPlane";

const fieldsOf = (fact: Fact): FactFields => ({ by: fact.by, at: fact.at, about: fact.about, text: fact.text });

/** A fact as the disk holds it now, only if it is the version the edit was suggested from. */
function current(facts: readonly Fact[], ref: { name: string; version: string }): Fact {
  const fact = factNamed(facts, ref.name);
  if (!fact) throw new Error(t().accept.memoryGone(ref.name));
  if (ref.version && fact.version !== ref.version) throw new Error(t().accept.memoryChanged(ref.name));
  return fact;
}

/** Applies one memory edit; its Undo. Throws (with the user's words) when the disk changed since it was suggested. */
export async function applyMemoryItem(projectId: string, item: MemoryItem, by: string): Promise<Undo> {
  if (item.op === "instructions") {
    const opened = await memoryInstructions(projectId);
    const before = opened?.text ?? "";
    const text = before.trim() ? `${before.replace(/\s+$/, "")}\n${item.text.trim()}\n` : `${item.text.trim()}\n`;
    const saved = await memoryWriteInstructions(projectId, text, opened?.version ?? null);
    if (saved.status !== "saved") throw new Error(t().accept.instructionsChanged);
    return async () => {
      const back = await memoryWriteInstructions(projectId, before, saved.version);
      if (back.status !== "saved") throw new Error(t().accept.undoChangedSince);
      memoryChanged(projectId);
    };
  }
  const { facts } = await memoryLearned(projectId);
  /** A new fact, unless one says it already (`besides` aside: the facts a merge replaces). */
  const writeNew = async (text: string, about: string, besides: readonly Fact[] = []): Promise<{ name: string; version: string } | null> => {
    if (facts.some((fact) => !besides.includes(fact) && sameText(fact.text, text))) return null;
    const name = nameFrom(text, facts.map((fact) => fact.name));
    const saved = await memoryWriteFact(projectId, name, { by, at: new Date().toISOString(), about: aboutOf(about), text: text.trim() }, null);
    if (saved.status !== "saved") throw new Error(t().accept.memoryChanged(name));
    return { name, version: saved.version };
  };
  const removeNew = async (made: { name: string; version: string } | null) => {
    if (!made) return;
    const removed = await memoryRemoveFact(projectId, made.name, made.version);
    if (removed.status !== "removed") throw new Error(t().accept.undoChangedSince);
  };
  const putBack = async (gone: readonly Fact[]) => {
    for (const fact of gone) await memoryWriteFact(projectId, fact.name, fieldsOf(fact), null);
  };
  switch (item.op) {
    case "add": {
      const made = await writeNew(item.text, item.about);
      return async () => {
        await removeNew(made);
        memoryChanged(projectId);
      };
    }
    case "forget": {
      const fact = current(facts, item.fact);
      const removed = await memoryRemoveFact(projectId, fact.name, fact.version);
      if (removed.status !== "removed") throw new Error(t().accept.memoryChanged(fact.name));
      return async () => {
        await putBack([fact]);
        memoryChanged(projectId);
      };
    }
    case "merge": {
      const merged = item.facts.map((ref) => current(facts, ref));
      // One of them already says it: it stays, and the others go.
      const kept = merged.find((fact) => sameText(fact.text, item.text));
      const made = kept ? null : await writeNew(item.text, item.about, merged);
      const gone: Fact[] = [];
      for (const fact of merged.filter((f) => f !== kept)) {
        const removed = await memoryRemoveFact(projectId, fact.name, fact.version);
        if (removed.status === "removed") gone.push(fact);
      }
      return async () => {
        await putBack(gone);
        await removeNew(made);
        memoryChanged(projectId);
      };
    }
  }
}

/** One memory edit accepted: applied, then decided. False (and said) when the disk refused it. */
export async function acceptMemoryItem(projectId: string, id: string, itemFingerprint: string): Promise<boolean> {
  const suggestion = find(projectId, id);
  const entry = suggestion?.draft.kind === "memory" ? suggestion.draft.items.find((i) => i.fingerprint === itemFingerprint && i.status === "new") : undefined;
  if (!suggestion || !entry) return false;
  let undo: Undo;
  try {
    undo = await applyMemoryItem(projectId, entry.item, byOf(suggestion));
  } catch (error) {
    toastError(t().accept.memoryFailed, { error });
    return false;
  }
  memoryChanged(projectId);
  await decideMemoryItem(projectId, id, itemFingerprint, "accepted");
  withUndo(t().accept.memoryApplied(1), undo);
  return true;
}

export async function dismissMemoryItem(projectId: string, id: string, itemFingerprint: string): Promise<void> {
  await decideMemoryItem(projectId, id, itemFingerprint, "dismissed");
}

/** Every memory edit still waiting, applied in order; those the disk refuses stay, said once. One Undo for all. */
export async function acceptAllMemory(projectId: string, id: string): Promise<void> {
  const suggestion = find(projectId, id);
  if (suggestion?.draft.kind !== "memory") return;
  const undos: Undo[] = [];
  let failure: unknown;
  for (const entry of suggestion.draft.items.filter((i) => i.status === "new")) {
    try {
      undos.push(await applyMemoryItem(projectId, entry.item, byOf(suggestion)));
      await decideMemoryItem(projectId, id, entry.fingerprint, "accepted");
    } catch (error) {
      failure ??= error;
    }
  }
  if (undos.length) {
    memoryChanged(projectId);
    tellAgent(suggestion, messages(suggestMessages).told.accepted(suggestion.title));
    withUndo(t().accept.memoryApplied(undos.length), async () => {
      for (const undo of [...undos].reverse()) await undo();
    });
  }
  if (failure) toastError(t().accept.memoryFailed, { error: failure });
}

// ---------------------------------------------------------------- follow-up

/** A memory skill's facts, kept or forgotten (with an Undo); either way the suggestion leaves the inbox. */
export async function answerFollowUp(projectId: string, id: string, forget: boolean): Promise<void> {
  const suggestion = find(projectId, id);
  if (!suggestion) return;
  await endFollowUp(projectId, id);
  if (!forget || suggestion.draft.kind !== "skill" || !suggestion.draft.facts?.length) return;
  const { facts } = await memoryLearned(projectId);
  const gone: Fact[] = [];
  for (const ref of suggestion.draft.facts) {
    const fact = factNamed(facts, ref.name);
    // A fact corrected since the skill was drafted is not the one it holds: it stays.
    if (!fact || (ref.version && fact.version !== ref.version)) continue;
    const removed = await memoryRemoveFact(projectId, fact.name, fact.version);
    if (removed.status === "removed") gone.push(fact);
  }
  memoryChanged(projectId);
  withUndo(t().followUp.forgotten(gone.length), async () => {
    for (const fact of gone) await memoryWriteFact(projectId, fact.name, fieldsOf(fact), null);
    memoryChanged(projectId);
  });
}
