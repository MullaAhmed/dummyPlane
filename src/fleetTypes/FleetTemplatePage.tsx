import { Network } from "lucide-react";
import { PlainInstructions } from "@/agentPresets/TemplatePage";
import { AGENT_PRESET_TEMPLATES } from "@/agentPresets/templates";
import { Tag } from "@/components/Tag";
import { Button } from "@/components/ui/button";
import { useMessages } from "@/i18n";
import { KIT_COLUMN, KIT_DETAIL, KIT_SCROLL, KitHead } from "@/libraryPage/kitParts";
import { DetailPart, PROSE, SETTING_HINT } from "@/settings/parts";
import { cn } from "@/lib/utils";
import { fleetTypesMessages } from "./messages";
import { sameName } from "./read";
import type { FleetType, FleetTypeTemplate } from "./types";

const PRESET_NAME = new Map(AGENT_PRESET_TEMPLATES.map((template) => [template.id, template.preset.name]));

/** A template, laid out as the fleet type it makes: its team, its phases and its instructions, read before it is added. */
export function FleetTemplatePage({ template, types, onAdd }: { template: FleetTypeTemplate; types: readonly FleetType[]; onAdd: () => void }) {
  const t = useMessages(fleetTypesMessages);
  const { type } = template;
  const here = types.some((one) => sameName(one.name, type.name));
  return (
    <section aria-label={type.name} data-template-preview={template.id} className={KIT_DETAIL}>
      <div className={KIT_SCROLL}>
        <div className={KIT_COLUMN}>
          <KitHead
            icon={Network}
            name={type.name}
            tags={
              <>
                <Tag>{t.gallery.tag}</Tag>
                {here && <Tag data-template-here>{t.gallery.here}</Tag>}
              </>
            }
            line={template.description()}
            actions={
              <Button type="button" size="sm" data-template-add="" onClick={onAdd}>
                {t.gallery.add}
              </Button>
            }
          />
          <DetailPart heading="h4" label={t.parts.team}>
            <ul className="flex flex-col gap-3">
              {type.roles.map((role) => (
                <li key={role.name} data-template-role={role.name} className={cn("flex flex-col text-(length:--text-ui) leading-5", PROSE)}>
                  <span className="flex flex-wrap items-center gap-x-2">
                    <span className="font-medium text-dp-text">{role.name}</span>
                    <span className="text-xs text-dp-text-3">
                      {[role.presetTemplateId ? PRESET_NAME.get(role.presetTemplateId) : t.workflow.presetNone, role.level ? t.levels[role.level] : null, role.maxAtOnce !== null ? t.workflow.width(role.maxAtOnce) : null].filter(Boolean).join(" · ")}
                    </span>
                  </span>
                  <span className="text-pretty text-dp-text-2">{role.description}</span>
                </li>
              ))}
            </ul>
          </DetailPart>
          {type.phases.length > 0 && (
            <DetailPart heading="h4" label={t.parts.phases}>
              <ol className="flex flex-col gap-3">
                {type.phases.map((phase, index) => (
                  <li key={phase.title} data-template-phase={phase.title} className={cn("flex flex-col text-(length:--text-ui) leading-5", PROSE)}>
                    <span className="font-medium text-dp-text">
                      <span className="mr-2 font-mono text-xs font-normal text-dp-text-3">{index + 1}</span>
                      {phase.title}
                    </span>
                    <span className="text-pretty text-dp-text-2">{phase.goal}</span>
                    {phase.gate.trim() && <span className="text-pretty text-dp-wait">{t.workflow.gate(phase.gate)}</span>}
                  </li>
                ))}
              </ol>
            </DetailPart>
          )}
          <DetailPart heading="h4" label={t.parts.instructions}>
            {type.playbook.trim() ? <PlainInstructions text={type.playbook.trim()} /> : <p className={SETTING_HINT}>{t.noInstructions}</p>}
          </DetailPart>
        </div>
      </div>
    </section>
  );
}
