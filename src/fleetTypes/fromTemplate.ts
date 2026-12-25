import { createPresetFromTemplate } from "@/agentPresets/createPreset";
import { agentPresetsStore } from "@/agentPresets/store";
import { AGENT_PRESET_TEMPLATES, type AgentPresetTemplate } from "@/agentPresets/templates";
import type { AgentPreset } from "@/agentPresets/types";
import { freeTypeName } from "./rosterEdit";
import { FleetTypeError, fleetTypesStore } from "./store";
import type { FleetRole, FleetType, FleetTypeTemplate } from "./types";

/** What adding a template made: the type, and the agent presets of the repo it had to make for its roles. */
export interface FleetTypeFromTemplate {
  type: FleetType;
  /** Only those made now: a preset the repo already had, found by name, is not listed. */
  createdPresets: AgentPreset[];
}

/**
 * Adds a fleet type template to a repo as an ordinary type, the user's to edit (Settings › Fleet types' "New from template").
 * Each role names an agent preset TEMPLATE: the repo's preset of that template's name (whatever its case) is the role's,
 * else one is made from the template, as Settings › Agent presets' own "New from template" does. Two roles naming one
 * preset template share one preset. The type takes a free name when its own is taken, the template's description in the
 * interface's language, and `templateId`.
 *
 * Everything is checked before anything is made (the project's presets and types read, every preset template named
 * known), so a refusal that can be foreseen leaves nothing behind. One that cannot (a preset the store refuses
 * halfway) is thrown, and the presets made so far stay: they are ordinary presets, and a second try finds them by name.
 * `presetTemplates`: the registry's unless a test gives its own.
 */
export async function createFromTemplate(
  projectId: string,
  template: FleetTypeTemplate,
  presetTemplates: readonly AgentPresetTemplate[] = AGENT_PRESET_TEMPLATES,
): Promise<FleetTypeFromTemplate> {
  for (const role of template.type.roles) {
    if (role.presetTemplateId !== null && !presetTemplates.some((candidate) => candidate.id === role.presetTemplateId)) {
      throw new FleetTypeError("presetTemplateMissing", role.presetTemplateId);
    }
  }
  await Promise.all([agentPresetsStore.getState().load(projectId), fleetTypesStore.getState().load(projectId)]);
  if (agentPresetsStore.getState().status[projectId] !== "ready" || fleetTypesStore.getState().status[projectId] !== "ready") throw new FleetTypeError("notRead");

  const createdPresets: AgentPreset[] = [];
  /** The preset each preset template stands for in this repo, once found or made: roles go one after the other, never together, so a second role naming it finds it. */
  const resolved = new Map<string, string>();
  const roles: FleetRole[] = [];
  for (const { presetTemplateId, ...role } of template.type.roles) {
    let presetId: string | null = null;
    if (presetTemplateId !== null) {
      presetId = resolved.get(presetTemplateId) ?? null;
      if (presetId === null) {
        const from = presetTemplates.find((candidate) => candidate.id === presetTemplateId)!;
        const found = agentPresetsStore.getState().byName(projectId, from.preset.name);
        if (found) presetId = found.id;
        else {
          const made = await createPresetFromTemplate(projectId, from);
          createdPresets.push(made);
          presetId = made.id;
        }
        resolved.set(presetTemplateId, presetId);
      }
    }
    roles.push({ ...role, presetId });
  }

  const type = await fleetTypesStore.getState().create(projectId, {
    ...template.type,
    roles,
    name: freeTypeName(template.type.name, fleetTypesStore.getState().list(projectId)),
    description: template.description(),
    templateId: template.id,
  });
  return { type, createdPresets };
}
