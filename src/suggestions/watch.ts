import { agentPresetsStore } from "@/agentPresets/store";
import { memoryLearned } from "@/memory/ipc";
import { memoryStore } from "@/memory/memoryStore";
import { workspacesStore } from "@/store/workspaces";
import { fleetSuggestion, joinBatch, memorySkillSuggestions, presetSuggestion, teamOf, withSpawnedKit, withTeam, type Batch, type SpawnNote } from "./detector";
import { presetFingerprint } from "./fingerprint";
import { fileSuggestion, mutate, refreshWaiting, type SuggestionInput } from "./store";

/**
 * Feeds dummyPlane's repeat detector (`./detector.ts`): each sub-agent spawn_agent opens (`noteSpawned`, from
 * `@/agents/spawn`), and each change of the memory (`installSuggestionWatch`). What it finds is filed; a suggestion
 * already waiting or decided is refused by the store, quietly. Never throws into its caller: a spawn opens whatever
 * the counting does.
 */

/** Each parent's open batch, by parent: in memory, a restart starts new ones. */
const batches = new Map<string, Batch>();

async function fileAll(projectId: string, found: readonly SuggestionInput[]) {
  for (const input of found) await fileSuggestion(projectId, input);
}

/** One sub-agent opened by spawn_agent in `projectId`: counted, and what it makes repeat is filed. */
export async function noteSpawned(projectId: string | null, note: SpawnNote): Promise<void> {
  if (!projectId) return;
  try {
    const batch = joinBatch(batches, note);
    // The project's presets, read before a kit is said to be none of theirs (read once, then from the store).
    await agentPresetsStore.getState().load(projectId);
    const team = teamOf(batch);
    const found = await mutate<SuggestionInput[]>(projectId, (value) => {
      const kits = withSpawnedKit(value.kits, note);
      const teams = team ? withTeam(value.teams, batch, team) : value.teams;
      if (kits === value.kits && teams === value.teams) return null;
      const presets = agentPresetsStore.getState().list(projectId);
      const kitKey = presetFingerprint(note.agent, note.kit);
      const fromKit = kits !== value.kits && kits[kitKey] ? presetSuggestion(kits[kitKey], presets) : null;
      const fromTeam = team && teams[team.fingerprint] ? fleetSuggestion(team.fingerprint, teams[team.fingerprint]) : null;
      return { value: { ...value, kits, teams }, result: [fromKit, fromTeam].filter((s): s is SuggestionInput => s !== null) };
    });
    if (found?.length) await fileAll(projectId, found);
  } catch (error) {
    console.warn("spawn not counted for suggestions", error);
  }
}

/** The memory's facts read and looked at: a subject with enough facts is a skill suggestion. */
export async function scanMemory(projectId: string | null): Promise<void> {
  if (!projectId) return;
  try {
    const { facts } = await memoryLearned(projectId);
    for (const input of memorySkillSuggestions(facts)) {
      const outcome = await fileSuggestion(projectId, input);
      // Waiting already: the facts of its subject as they are now (one more, one corrected), its versions with them.
      if ("refused" in outcome && outcome.refused === "waiting") await refreshWaiting(projectId, input);
    }
  } catch (error) {
    console.warn("memory not read for suggestions", error);
  }
}

/** From boot: each change of the memory's files through dummyPlane (an agent's remember, the tab) is looked at, in the project on screen. */
export function installSuggestionWatch(): () => void {
  return memoryStore.subscribe((state, previous) => {
    if (state.revision !== previous.revision) void scanMemory(workspacesStore.getState().projectId);
  });
}

/** Forgets the open batches (tests). */
export function resetSuggestionWatch() {
  batches.clear();
}
