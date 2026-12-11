import { Button } from "@/components/ui/button";
import { useMessages } from "@/i18n";
import { cn } from "@/lib/utils";
import { modelLabel } from "@/mission/router";
import { CARD_GRID, GALLERY_CARD, GROUP_HEADING, SETTING_HINT } from "@/settings/parts";
import { MARK } from "./Marks";
import { agentPresetsMessages } from "./messages";
import { presetCounts } from "./presetLists";
import { templatePreset } from "./TemplateDialog";
import { FLEET_ROLE_TEMPLATE_IDS, type AgentPresetTemplate } from "./templates";
import type { AgentPreset } from "./types";

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * The Templates tab of Settings > Agent presets: every template of the registry as a card, to be read before one is
 * picked: its name, what it is for, what it sets up, and "Add…", which shows what this PC lacks of it before anything
 * is added (`TemplateDialog`). It was a drop-down of twenty one-line rows over the editor (the user, 2026-12-11:
 * "presets and fleets get their own template tabs"). The presets for any repo first, then the roles a fleet type
 * names; one the repo already holds under the template's name says so.
 */
export function TemplateGallery({ templates, presets, onPick }: { templates: readonly AgentPresetTemplate[]; presets: readonly AgentPreset[]; onPick: (template: AgentPresetTemplate) => void }) {
  const t = useMessages(agentPresetsMessages);
  const general = templates.filter((template) => !FLEET_ROLE_TEMPLATE_IDS.has(template.id));
  const roles = templates.filter((template) => FLEET_ROLE_TEMPLATE_IDS.has(template.id));
  const card = (template: AgentPresetTemplate) => {
    const preset = templatePreset(template);
    const facts = [preset.model ? modelLabel(preset.model) : t.routerShort, ...presetCounts(preset, t.counts)].join(" · ");
    const here = presets.some((p) => sameName(p.name, preset.name));
    return (
      <li key={template.id} data-template={template.id} className={GALLERY_CARD}>
        <div className="flex items-start gap-2">
          <h5 className="min-w-0 flex-1 text-(length:--text-ui) leading-5 font-medium text-dp-text">{preset.name}</h5>
          {here && (
            <span data-template-here className={cn("shrink-0", MARK)}>
              {t.gallery.here}
            </span>
          )}
        </div>
        <p className={cn("flex-1", SETTING_HINT)}>{template.description(t)}</p>
        <p className="text-xs text-dp-text-3">{facts}</p>
        <div>
          <Button type="button" variant="outline" size="sm" data-template-add onClick={() => onPick(template)}>
            {t.gallery.add}
          </Button>
        </div>
      </li>
    );
  };
  const group = (label: string, list: readonly AgentPresetTemplate[]) =>
    list.length > 0 && (
      <section className="flex flex-col gap-2">
        {/* One group needs no heading: there is nothing to tell it from. */}
        {general.length > 0 && roles.length > 0 && <h4 className={GROUP_HEADING}>{label}</h4>}
        <ul className={CARD_GRID}>{list.map(card)}</ul>
      </section>
    );
  return (
    <div data-template-gallery className="flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto px-6 py-4">
      {group(t.templateGroups.general, general)}
      {group(t.templateGroups.roles, roles)}
    </div>
  );
}
