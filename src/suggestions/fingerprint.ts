import { flat } from "@/memory/facts";
import type { AgentId } from "@/ipc/pty";
import type { Draft, Kit, MemoryItem, RoleDraft } from "./types";

/**
 * A suggestion's fingerprint names what is suggested, never the evidence for it (docs/design/suggestions.md): one more
 * spawn of a kit, one more fact of a subject, leaves it the same, so a dismissed suggestion does not come back.
 */

/** 32-bit FNV-1a, in hex, as the presets' fingerprint (`@/agentPresets/fingerprint`). */
export function fnv1a(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

/** A list of names as a set: trimmed, lowercased, without blanks or doubles, sorted. */
export const nameSet = (names: readonly string[]): string[] => [...new Set(names.map((n) => n.trim().toLowerCase()).filter(Boolean))].sort();

/** A kit as a set, whatever its order and case. */
export const kitKey = (kit: Kit): string => JSON.stringify([nameSet(kit.skills), nameSet(kit.plugins), nameSet(kit.mcpServers)]);

export const isEmptyKit = (kit: Kit): boolean => kit.skills.length + kit.plugins.length + kit.mcpServers.length === 0;

/** Two kits are the same set of names. */
export const sameKit = (a: Kit, b: Kit): boolean => kitKey(a) === kitKey(b);

/** A text compared as `sameText` does: case and spacing aside. */
const textKey = (text: string) => flat(text).toLowerCase();

/** A free name as a skill's folder name: lowercase letters, digits and single hyphens, at most 64. */
export function slugOf(text: string): string {
  return flat(text)
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .join("-")
    .slice(0, 64)
    .replace(/-+$/, "");
}

export const presetFingerprint = (agent: AgentId, kit: Kit): string => `preset:${agent}:${fnv1a(kitKey(kit))}`;

/** A role as the detector tells roles apart: its kit, its kind of work and its level. */
export const roleKey = (role: Pick<RoleDraft, "skills" | "plugins" | "mcpServers" | "level"> & { kind?: string | null }): string =>
  JSON.stringify([kitKey(role), role.kind ?? "", role.level ?? ""]);

export const teamFingerprint = (roleKeys: readonly string[]): string => `fleet:${fnv1a(JSON.stringify([...new Set(roleKeys)].sort()))}`;

/** A fleet type an agent drafts: by the names of its roles, whatever their order and case. */
export const fleetTypeFingerprint = (roles: readonly Pick<RoleDraft, "name">[]): string => `fleet:${fnv1a(JSON.stringify(nameSet(roles.map((r) => r.name))))}`;

export const skillFingerprint = (name: string): string => `skill:${slugOf(name)}`;
export const memorySkillFingerprint = (about: string): string => `skill:memory:${textKey(about)}`;
export const pluginFingerprint = (plugin: string): string => `plugin:${plugin.trim().toLowerCase()}`;

export function memoryItemFingerprint(item: MemoryItem): string {
  switch (item.op) {
    case "add":
      return `memory:add:${fnv1a(textKey(item.text))}`;
    case "merge":
      return `memory:merge:${fnv1a(JSON.stringify(nameSet(item.facts.map((f) => f.name))))}`;
    case "forget":
      return `memory:forget:${item.fact.name.trim().toLowerCase()}`;
    case "instructions":
      return `memory:instructions:${fnv1a(textKey(item.text))}`;
  }
}

/** A memory suggestion's: its items', sorted. */
export const memoryFingerprint = (itemFingerprints: readonly string[]): string => `memory:${fnv1a(JSON.stringify([...itemFingerprints].sort()))}`;

/** The fingerprint of a draft an agent files (the detector's are made where it counts). */
export function draftFingerprint(draft: Draft): string {
  switch (draft.kind) {
    case "preset":
      // A preset of instructions alone has no kit to tell it by: its name does.
      return isEmptyKit(draft) ? `preset:${draft.agent}:name:${slugOf(draft.name)}` : presetFingerprint(draft.agent, draft);
    case "fleetType":
      return fleetTypeFingerprint(draft.roles);
    case "skill":
      return skillFingerprint(draft.name);
    case "plugin":
      return pluginFingerprint(draft.plugin);
    case "memory":
      return memoryFingerprint(draft.items.map((i) => i.fingerprint));
  }
}
