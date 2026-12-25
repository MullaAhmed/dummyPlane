import { MARK } from "@/agentPresets/Marks";
import { Button } from "@/components/ui/button";
import { useMessages } from "@/i18n";
import { cn } from "@/lib/utils";
import { CARD_GRID, FORM_PAGE, GALLERY_CARD, SETTING_HINT } from "@/settings/parts";
import { fleetTypesMessages } from "./messages";
import { sameName } from "./read";
import type { FleetType, FleetTypeTemplate } from "./types";

/**
 * The Templates tab of Settings > Fleet types: every fleet type template as a card (its name, what kind of mission it is
 * for, how many roles and phases it brings) with "Add", as the agent presets' templates are (`TemplateGallery`). It
 * was a drop-down under "New fleet type". One the repo already holds under the template's name says so.
 */
export function FleetTemplateGallery({ templates, types, onPick }: { templates: readonly FleetTypeTemplate[]; types: readonly FleetType[]; onPick: (template: FleetTypeTemplate) => void }) {
  const t = useMessages(fleetTypesMessages);
  return (
    <div data-template-gallery className={cn(FORM_PAGE, "pt-(--page-top) pb-8")}>
      <ul className={CARD_GRID}>
        {templates.map((template) => {
          const here = types.some((type) => sameName(type.name, template.type.name));
          return (
            <li key={template.id} data-template={template.id} className={GALLERY_CARD}>
              <div className="flex items-start gap-2">
                <h5 className="min-w-0 flex-1 text-(length:--text-ui) leading-5 font-medium text-dp-text">{template.type.name}</h5>
                {here && (
                  <span data-template-here className={cn("shrink-0", MARK)}>
                    {t.gallery.here}
                  </span>
                )}
              </div>
              <p className={cn("flex-1", SETTING_HINT)}>{template.description()}</p>
              <p className="text-xs text-dp-text-3">{[t.counts.roles(template.type.roles.length), t.counts.phases(template.type.phases.length)].join(" · ")}</p>
              <div>
                <Button type="button" variant="outline" size="sm" data-template-add onClick={() => onPick(template)}>
                  {t.gallery.add}
                </Button>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
