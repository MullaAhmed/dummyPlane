import { freeName } from "@/agentPresets/presetLists";
import { presetFingerprint } from "@/agentPresets/fingerprint";
import { showFreshPreset } from "@/agentPresets/presetsIntentStore";
import { agentPresetsStore } from "@/agentPresets/store";
import { readAgentPreset, type AgentPreset, type CarriedMcpServer } from "@/agentPresets/types";
import { showFleetType } from "@/fleetTypes/fleetTypesIntentStore";
import { freeTypeName } from "@/fleetTypes/rosterEdit";
import { FleetTypeError, fleetTypesStore } from "@/fleetTypes/store";
import type { FleetType } from "@/fleetTypes/types";
import { approvedCopy } from "./ipc";
import type { CopiedPreset, LibraryItem } from "./types";

/*
 * "Add to mine" (docs/design/library.md, "The Library's items"): a shared preset or fleet type the user approved becomes
 * one of their own, and from then on starts, is edited and is chosen like any other. First what it would add is shown
 * (`lookAtCopy`), then the user's press saves just that (`addToMine`). For a press of the user's alone: `reach.test.ts`
 * names every file that may call these.
 */

/** What a preset lets an agent do, to read before it is added. */
export interface Gives {
  agent: AgentPreset["agent"];
  /** Null: what a terminal without a preset would run on. */
  model: string | null;
  effort: AgentPreset["effort"];
  /** Null: the CLI as the user set it up. */
  permission: AgentPreset["permission"];
  /** Programs it starts by itself: a server's command and arguments, in full. */
  carried: CarriedMcpServer[];
  /** What it turns on of what is installed. */
  servers: string[];
  plugins: string[];
  skills: string[];
  subagents: string[];
  /** Claude in Chrome is among its servers: the user's own browser. */
  chrome: boolean;
  instructions: string;
}

export interface PresetToAdd {
  key: string;
  /** The name it gets: its own, or a free one ("Reviewer (2)") where the user has another of that name. Never a replacement. */
  name: string;
  /** The id of the user's own that is this very one, so that none is made. */
  mine: string | null;
  gives: Gives;
  /** Values its author left out, such as a key: the user fills them in once it is added (one of theirs may have them). Until then that server may not work. */
  fill: { server: string; name: string }[];
  content: AgentPreset;
}

/** What "Add to mine" would add: nothing is saved yet. */
export interface ToAdd {
  projectId: string;
  kind: "preset" | "fleet";
  /** The preset itself, or each one the fleet type's roles name. */
  presets: PresetToAdd[];
  fleet: { name: string; content: FleetType } | null;
}

export interface Added {
  projectId: string;
  kind: "preset" | "fleet";
  id: string;
  name: string;
  /** The presets made for a fleet type's roles, by name; those the user had already are not listed. */
  presets: string[];
  /** What is left to fill in, by the preset's name. */
  fill: { preset: string; server: string; name: string }[];
}

const CHROME = "claude-in-chrome";

const givesOf = (preset: AgentPreset): Gives => ({
  agent: preset.agent,
  model: preset.model,
  effort: preset.effort,
  permission: preset.permission,
  carried: preset.carriedMcpServers,
  servers: preset.mcpServers.filter((name) => name !== CHROME),
  plugins: preset.plugins,
  skills: preset.skills,
  subagents: preset.subagents,
  chrome: preset.mcpServers.includes(CHROME),
  instructions: preset.instructions,
});

/** `preset` with the values `fill` names emptied: what the user filled in makes it no other preset. */
const unfilled = (preset: AgentPreset, fill: PresetToAdd["fill"]): AgentPreset => ({
  ...preset,
  carriedMcpServers: preset.carriedMcpServers.map((server) => ({
    ...server,
    env: Object.fromEntries(Object.entries(server.env).map(([name, value]) => [name, fill.some((one) => one.server === server.name && one.name === name) ? "" : value])),
  })),
});

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

async function readMine(projectId: string) {
  await Promise.all([agentPresetsStore.getState().load(projectId), fleetTypesStore.getState().load(projectId)]);
  // What cannot be read is not empty: a name would look free.
  if (agentPresetsStore.getState().status[projectId] !== "ready" || fleetTypesStore.getState().status[projectId] !== "ready") throw new FleetTypeError("notRead");
}

/**
 * What adding a shared preset or fleet type would add, as the user approved it. Null when that version is not there any
 * more or is not approved: read the Library again. `configDir`: the account the Library is shown for.
 */
export async function lookAtCopy(projectId: string, item: Pick<LibraryItem, "kind" | "key" | "fingerprint">, configDir?: string): Promise<ToAdd | null> {
  if ((item.kind !== "preset" && item.kind !== "fleet") || item.fingerprint === null) return null;
  const copied = await approvedCopy(projectId, item, item.fingerprint, configDir);
  if (!copied) return null;
  await readMine(projectId);
  const own = agentPresetsStore.getState().list(projectId);
  const named = [...own];
  const presets = copied.presets.map(({ key, content, missingValues: fill }: CopiedPreset): PresetToAdd => {
    const preset = readAgentPreset(content);
    if (!preset) throw new Error(`the shared preset ${key} does not read`);
    const mine = own.find((one) => sameName(one.name, preset.name) && presetFingerprint(unfilled(one, fill)) === presetFingerprint(unfilled(preset, fill)));
    const name = mine?.name ?? freeName(preset.name.trim(), named);
    if (!mine) named.push({ ...preset, name });
    return { key, name, mine: mine?.id ?? null, gives: givesOf(preset), fill, content: preset };
  });
  const fleet = copied.fleet && { content: copied.fleet, name: freeTypeName(copied.fleet.name, fleetTypesStore.getState().list(projectId)) };
  return { projectId, kind: item.kind, presets, fleet };
}

/**
 * Saves what `lookAtCopy` showed, and nothing else, among the user's own. A name taken since gets a free one. A preset the
 * store refuses halfway leaves those made before it: ordinary presets, found again by a second try.
 */
export async function addToMine({ projectId, kind, presets, fleet }: ToAdd): Promise<Added> {
  await readMine(projectId);
  const store = agentPresetsStore.getState();
  const ids = new Map<string, string>();
  const made: AgentPreset[] = [];
  const fill: Added["fill"] = [];
  for (const one of presets) {
    if (one.mine !== null && store.get(projectId, one.mine)) {
      ids.set(one.key, one.mine);
      continue;
    }
    const { id: _, ...content } = one.content;
    const preset = await store.create(projectId, { ...content, name: freeName(one.name, agentPresetsStore.getState().list(projectId)) });
    made.push(preset);
    ids.set(one.key, preset.id);
    fill.push(...one.fill.map((value) => ({ preset: preset.name, ...value })));
  }
  if (kind === "preset") {
    const id = ids.get(presets[0].key)!;
    return { projectId, kind, id, name: agentPresetsStore.getState().get(projectId, id)!.name, presets: [], fill };
  }
  const { id: _, ...type } = fleet!.content;
  const roles = type.roles.map((role) => {
    if (role.presetId === null) return role;
    const presetId = ids.get(role.presetId.replace(/^shared:preset:/, ""));
    // A role without its preset would run with everything installed.
    if (!presetId) throw new Error(`the preset of the role ${role.name} was not in the copy`);
    return { ...role, presetId };
  });
  const name = freeTypeName(fleet!.name, fleetTypesStore.getState().list(projectId));
  const added = await fleetTypesStore.getState().create(projectId, { ...type, roles, name });
  return { projectId, kind, id: added.id, name: added.name, presets: made.map((preset) => preset.name), fill };
}

/** Its editor, in the Library: what is left to fill in is there, a server's empty value among its variables. */
export function showAdded({ projectId, kind, id }: Added) {
  if (kind === "preset") showFreshPreset(projectId, id);
  else showFleetType(projectId, id);
}
