import { useEffect, useState } from "react";
import { ChevronRight, SlidersHorizontal } from "lucide-react";
import { launchPresetAt } from "@/agentPresets/launchPreset";
import { agentPresetsStore, useAgentPresets } from "@/agentPresets/store";
import { presetPurpose } from "@/agentPresets/types";
import { canvasMessages } from "@/canvas/messages";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useMessages } from "@/i18n";
import { cn } from "@/lib/utils";
import { useProjects } from "@/store/projects";
import { isAvailable, useAgents } from "./agentsStore";
import { AGENTS } from "./catalog";
import { brandTile, NAME, NEUTRAL_TILE, ROW, SUB, TILE } from "./menuRows";
import type { Point } from "./terminals";

/** The ＋ menu's presets: none before the project's are read, and then no row at all. */
export function useMenuPresets() {
  const projectId = useProjects((s) => s.activeId);
  useEffect(() => {
    if (projectId) void agentPresetsStore.getState().load(projectId).catch(() => undefined);
  }, [projectId]);
  return useAgentPresets((s) => (projectId ? s.byProject[projectId]?.presets : undefined)) ?? [];
}

/**
 * "Your presets": one row, the list beside it. A press starts an agent from the preset, as the presets panel does: in
 * the middle of the canvas, or at `at` where the menu was opened for a spot on it.
 */
export function PresetsMenuRow({ presets, side, at, onStart }: { presets: ReturnType<typeof useMenuPresets>; side: "left" | "right"; at?: Point; onStart: () => void }) {
  const t = useMessages(canvasMessages).presetsMenu;
  const agents = useAgents((s) => s.agents);
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button type="button" variant="ghost" data-presets-pick className={ROW}>
          <span className={NEUTRAL_TILE}>
            <SlidersHorizontal />
          </span>
          <span className="min-w-0 flex-1">
            <span className={NAME}>{t.row}</span>
            <span className={SUB}>{presets.map((preset) => preset.name).join(", ")}</span>
          </span>
          <ChevronRight className="size-3.5 shrink-0 text-dp-text-2" />
        </Button>
      </PopoverTrigger>
      <PopoverContent side={side} align="start" data-preset-list className="flex w-72 flex-col p-1" aria-label={t.row}>
        {presets.map((preset) => {
          const meta = AGENTS[preset.agent];
          // Before the agents are looked for, none is known to be missing.
          const usable = agents.length === 0 || isAvailable(agents, preset.agent);
          const line = usable ? presetPurpose(preset) : t.notFound(meta.label);
          return (
            <Button
              key={preset.id}
              type="button"
              variant="ghost"
              data-menu-preset={preset.id}
              disabled={!usable}
              onClick={() => {
                setOpen(false);
                onStart();
                void launchPresetAt(preset.id, undefined, at);
              }}
              className={cn(ROW, "shrink-0 disabled:opacity-100")}
            >
              <span className={cn(TILE, "group-disabled/button:opacity-50")} style={brandTile(meta.tint)}>
                <meta.Icon />
              </span>
              <span className="min-w-0 flex-1">
                <span title={preset.name} className={cn(NAME, "group-disabled/button:text-dp-text-3")}>
                  {preset.name}
                </span>
                {line && <span className={cn(SUB, "group-disabled/button:text-dp-text-3")}>{line}</span>}
              </span>
            </Button>
          );
        })}
      </PopoverContent>
    </Popover>
  );
}
