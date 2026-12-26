import { useEffect, useState } from "react";
import { Plus } from "lucide-react";
import { useInstalledExtras } from "@/canvas/CodexExtras";
import { useClaudeExtensions } from "@/canvas/ExtensionList";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useMessages } from "@/i18n";
import { libraryPageMessages } from "@/libraryPage/messages";
import { DetailPart, SETTING_HINT } from "@/settings/parts";
import { useActiveFolder } from "@/store/workspaceFolder";
import { presetTakes } from "./parts";
import { PRESET_FIELD, presetNames } from "./presetLists";
import { showPreset } from "./presetsIntentStore";
import { savePreset } from "./save";
import { agentPresetsStore, useAgentPresets } from "./store";
import type { AgentPreset } from "./types";

/*
 * "In presets", on a skill's page and a plugin's: the presets that name it, and the menu that puts it in one or takes it
 * out, the same change as the preset's own Edit. A preset is offered only when its tool finds the thing in this folder: a
 * name it does not know would only be missing at the start.
 */

const NONE: readonly AgentPreset[] = [];

/** What a preset of either tool calls the thing: the first of `ids` its tool lists here, undefined when it finds none. */
export type NamedFor = (preset: AgentPreset) => string | undefined;

/** How each tool names a skill, or a plugin, in this folder. `ids`: what it may be called, the surest first. */
export function useNamedFor(kind: "skills" | "plugins", ids: readonly string[], projectId: string): { named: NamedFor; reading: boolean } {
  const cwd = useActiveFolder().folder;
  const codexToo = useAgentPresets((s) => (s.byProject[projectId]?.presets ?? NONE).some((p) => p.agent === "codex"));
  const claude = useClaudeExtensions(cwd, undefined, cwd !== "").lists;
  const codex = useInstalledExtras("codex", cwd, codexToo && cwd !== "").listing;
  const known = {
    claude: claude.state === "ready" ? new Set((claude.data[kind] ?? []).filter((item) => !item.fixed).map((item) => item.id)) : null,
    codex: codex.state === "ready" ? new Set(codex.installed[kind].filter((item) => !item.locked).map((item) => item.name)) : null,
  };
  return {
    named: (preset) => (preset.agent === "claude" || preset.agent === "codex" ? ids.find((id) => known[preset.agent as "claude" | "codex"]?.has(id)) : undefined),
    reading: claude.state === "loading" || (codexToo && codex.state === "loading"),
  };
}

export function InPresets({ projectId, kind, name, ids }: { projectId: string; kind: "skills" | "plugins"; name: string; ids: readonly string[] }) {
  const t = useMessages(libraryPageMessages);
  const presets = useAgentPresets((s) => s.byProject[projectId]?.presets ?? NONE);
  const { named, reading } = useNamedFor(kind, ids, projectId);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    void agentPresetsStore.getState().load(projectId).catch(() => undefined);
  }, [projectId]);
  const holds = (preset: AgentPreset) => ids.some((id) => presetNames(preset, kind).includes(id));
  const within = presets.filter((preset) => presetTakes(preset.agent, kind) && holds(preset));
  const offered = presets.filter((preset) => presetTakes(preset.agent, kind) && (holds(preset) || named(preset) !== undefined));
  /** Read from the preset as it is stored then, so two quick picks both count. */
  const put = (preset: AgentPreset, on: boolean) => {
    const id = named(preset);
    void savePreset(projectId, preset.id, (latest) => {
      const names = presetNames(latest, kind).filter((held) => !ids.includes(held));
      return on && id === undefined ? null : { [PRESET_FIELD[kind]]: on ? [...names, id!] : names };
    });
  };
  return (
    <DetailPart data-in-presets="" label={t.inPresets}>
      <div className="flex flex-wrap items-center gap-1.5">
        {within.length === 0 && <span className={SETTING_HINT}>{t.inNoPreset}</span>}
        {within.map((preset) => (
          <Button key={preset.id} type="button" variant="secondary" size="xs" data-in-preset={preset.id} onClick={() => showPreset(projectId, preset.id)} className="font-normal">
            {preset.name}
          </Button>
        ))}
        <DropdownMenu open={open} onOpenChange={setOpen}>
          <DropdownMenuTrigger asChild>
            <Button type="button" variant="outline" size="xs" data-add-to-preset aria-label={t.addToPresetLabel(name)}>
              <Plus data-icon="inline-start" />
              {t.addToPreset}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="max-h-80 w-64 overflow-y-auto">
            <DropdownMenuLabel>{t.addToPreset}</DropdownMenuLabel>
            {offered.length === 0 && <DropdownMenuItem disabled>{reading ? t.readingPresets : t.noPresets}</DropdownMenuItem>}
            {offered.map((preset) => (
              // It stays open: a skill often goes in several.
              <DropdownMenuCheckboxItem key={preset.id} data-preset-pick={preset.id} checked={holds(preset)} onCheckedChange={(on) => put(preset, on)} onSelect={(event) => event.preventDefault()}>
                <span className="min-w-0 flex-1 truncate">{preset.name}</span>
              </DropdownMenuCheckboxItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </DetailPart>
  );
}
