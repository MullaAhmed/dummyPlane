import { Check, SlidersHorizontal, TriangleAlert } from "lucide-react";
import { canvasMessages } from "@/canvas/messages";
import { Tag } from "@/components/Tag";
import { Button } from "@/components/ui/button";
import { FLEET_TYPE_TEMPLATES } from "@/fleetTypes/templates";
import { useMessages } from "@/i18n";
import { KIT_COLUMN, KIT_DETAIL, KIT_SCROLL, KitHead } from "@/libraryPage/kitParts";
import { modelLabel } from "@/mission/router";
import { DetailPart, SETTING_HINT } from "@/settings/parts";
import { agentPresetsMessages } from "./messages";
import { freeName, missingText } from "./presetLists";
import { KIT_CHIP } from "./PresetKit";
import { usePresetMissing } from "./presetMissing";
import { templatePreset, type AgentPresetTemplate } from "./templates";
import type { AgentPreset } from "./types";

/** The fleet type each role is for: the first that names it, as a fixer serves several. */
const FLEET_OF: ReadonlyMap<string, string> = new Map([...FLEET_TYPE_TEMPLATES].reverse().flatMap((fleet) => fleet.type.roles.flatMap((role) => (role.presetTemplateId ? [[role.presetTemplateId, fleet.type.name] as const] : []))));

export const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** The instructions as the agent gets them, every character kept: only a line's own mark (`#`, `-`) becomes its look. */
export function PlainInstructions({ text }: { text: string }) {
  return (
    <div data-template-instructions="" className="max-w-[72ch] text-(length:--text-ui) leading-5 break-words text-dp-text-2">
      {text.split("\n").map((line, i) => {
        const heading = /^#{1,6}\s+(.*)$/.exec(line);
        if (heading) return <h6 key={i} className="pt-2 pb-1 font-medium text-dp-text first:pt-0">{heading[1]}</h6>;
        const item = /^(\s*)[-*]\s+(.*)$/.exec(line);
        if (item)
          return (
            <p key={i} className="grid grid-cols-[1rem_minmax(0,1fr)] pb-1" style={item[1] ? { marginLeft: `${item[1].length / 2}rem` } : undefined}>
              <span aria-hidden>•</span>
              <span className="whitespace-pre-wrap">{item[2]}</span>
            </p>
          );
        return line.trim() ? <p key={i} className="pb-1 whitespace-pre-wrap">{line}</p> : <div key={i} className="h-2" />;
      })}
    </div>
  );
}

/** A template, laid out as the preset it makes: read whole, with what this PC lacks of it, before it is added. */
export function TemplatePage({ template, presets, cwd, onAdd }: { template: AgentPresetTemplate; presets: readonly AgentPreset[]; cwd: string; onAdd: () => void }) {
  const t = useMessages(agentPresetsMessages);
  const sel = useMessages(canvasMessages).selection;
  const m = t.templates;
  const preset = templatePreset(template);
  const missing = usePresetMissing(cwd, preset);
  const here = presets.some((p) => sameName(p.name, preset.name));
  const fleet = FLEET_OF.get(template.id);
  const kinds = [
    { label: t.kinds.skills, names: preset.skills },
    { label: t.kinds.plugins, names: preset.plugins.map((id) => id.split("@")[0] || id) },
    { label: t.kinds.mcp, names: [...preset.mcpServers, ...preset.carriedMcpServers.map((s) => s.name)] },
    { label: t.kinds.agents, names: preset.subagents },
  ].filter((kind) => kind.names.length > 0);
  return (
    <section aria-label={preset.name} data-template-preview={template.id} className={KIT_DETAIL}>
      <div className={KIT_SCROLL}>
        <div className={KIT_COLUMN}>
          <KitHead
            icon={SlidersHorizontal}
            name={preset.name}
            tags={
              <>
                <Tag>{m.tag}</Tag>
                {here && <Tag data-template-here>{t.gallery.here}</Tag>}
              </>
            }
            line={template.description(t)}
            actions={
              <Button type="button" size="sm" data-template-add="" onClick={onAdd}>
                {t.create.add}
              </Button>
            }
          />
          {here && <p className={`${SETTING_HINT} pb-4`}>{t.create.hereNext(freeName(preset.name, presets))}</p>}
          <DetailPart heading="h4" label={t.kit.title}>
            {kinds.length === 0 && <p className={SETTING_HINT}>{t.create.noKit}</p>}
            {kinds.map((kind) => (
              <div key={kind.label} className="flex items-start gap-4">
                <span className="w-24 shrink-0 text-(length:--text-ui) leading-6 text-dp-text-2">{kind.label}</span>
                <ul aria-label={kind.label} className="flex min-w-0 flex-wrap gap-1.5">
                  {kind.names.map((name) => (
                    <li key={name} className={KIT_CHIP}>
                      <span className="truncate">{name}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
            <div data-template-missing aria-live="polite" className="text-(length:--text-ui) leading-5 empty:hidden">
              {missing === null ? (
                <p className="text-dp-text-3">{m.checking}</p>
              ) : missing.length > 0 ? (
                <div className="flex flex-col gap-1 pt-1">
                  <p className="flex items-center gap-2 font-medium text-dp-text">
                    <TriangleAlert aria-hidden className="size-4 shrink-0 text-dp-wait" />
                    {m.missingHere(missing.length)}
                  </p>
                  <p className={SETTING_HINT}>{m.missingNext(missing.length)}</p>
                  <ul className="flex flex-col gap-1 pt-1">
                    {missing.map((item) => (
                      <li key={`${item.kind}:${item.name}`} data-missing-item={item.name} className="text-dp-text-2">
                        <span className="font-mono text-xs break-all text-dp-text">{item.name}</span> · {missingText(item, t.missing)}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : (
                kinds.length > 0 && (
                  <p className="flex items-center gap-2 text-dp-text-2">
                    <Check aria-hidden className="size-4 shrink-0 text-dp-ok" />
                    {m.allHere}
                  </p>
                )
              )}
            </div>
          </DetailPart>
          <DetailPart heading="h4" label={t.general.launch}>
            <dl className="grid grid-cols-[6rem_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-(length:--text-ui) leading-5">
              <dt className="text-dp-text-2">{m.model}</dt>
              <dd className="text-dp-text">{preset.model ? modelLabel(preset.model) : t.general.routerDecides}</dd>
              {preset.effort && (
                <>
                  <dt className="text-dp-text-2">{m.effort}</dt>
                  <dd className="text-dp-text">{sel.efforts[preset.effort]}</dd>
                </>
              )}
              {fleet && (
                <>
                  <dt className="text-dp-text-2">{m.fleet}</dt>
                  <dd className="text-dp-text">{fleet}</dd>
                </>
              )}
            </dl>
          </DetailPart>
          {preset.instructions.trim() && (
            <DetailPart heading="h4" label={t.instructions.label}>
              <PlainInstructions text={preset.instructions.trim()} />
            </DetailPart>
          )}
        </div>
      </div>
    </section>
  );
}
