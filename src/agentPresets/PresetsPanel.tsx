import { useEffect, useRef, type ReactNode } from "react";
import { Settings2, SlidersHorizontal, X } from "lucide-react";
import { EmptyState } from "@/components/EmptyState";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { InlineProblem } from "@/components/InlineProblem";
import { Button } from "@/components/ui/button";
import { useMessages } from "@/i18n";
import { returnFocus, useOpener } from "@/lib/focusReturn";
import { cn } from "@/lib/utils";
import { modelLabel } from "@/mission/router";
import { IconButton } from "@/shell/buttons";
import { LANE_BOTTOM, LANE_RIGHT, LANE_TOP } from "@/shell/layout";
import { useLaneOccupant } from "@/shell/lane";
import { useProjects } from "@/store/projects";
import { isCanvas, useWorkspaces } from "@/store/workspaces";
import { launchPresetAt } from "./launchPreset";
import { agentPresetsMessages } from "./messages";
import { Marks } from "./Marks";
import { presetCounts } from "./presetLists";
import { endPresetDrag, startPresetDrag } from "./presetDrag";
import { closePresetsPanel, editPresets, installPresetsPanelFold, usePresetsPanel } from "./presetsPanelState";
import { agentPresetsStore, useAgentPresets } from "./store";
import type { AgentPreset } from "./types";

const NO_PRESETS: readonly AgentPreset[] = [];

/**
 * Where the Presets panel lives in the project view: while it is open, in the right lane. It gives way to the Agents
 * panel and to a work window (`installPresetsPanelFold`). An error stays inside it, the way `fallback` draws it.
 */
export function PresetsPanelHost({ fallback }: { fallback: (error: Error, retry: () => void) => ReactNode }) {
  const open = usePresetsPanel((s) => s.open);
  useEffect(() => installPresetsPanelFold(), []);
  if (!open) return null;
  return (
    <ErrorBoundary scope="presets panel" fallback={fallback}>
      <PresetsPanel />
    </ErrorBoundary>
  );
}

/**
 * The repo's agent presets, in the right lane (shell/layout.ts), its width and its edges, as the Agents panel stands:
 * the one occupant while it is open. Click one to start an agent from it, or drag it onto the canvas to start it
 * there; Default and Sub-agent default are marked. "Edit presets" opens Settings on the Agent presets section.
 */
export function PresetsPanel() {
  const t = useMessages(agentPresetsMessages);
  const p = t.panel;
  // On screen, it holds the lane: the work area, the launches and the camera keep clear of it.
  useLaneOccupant("presets");
  const projectId = useProjects((s) => s.activeId);
  const status = useAgentPresets((s) => (projectId ? s.status[projectId] : undefined));
  const presets = useAgentPresets((s) => (projectId ? (s.byProject[projectId]?.presets ?? NO_PRESETS) : NO_PRESETS));
  const defaultId = useAgentPresets((s) => (projectId ? (s.byProject[projectId]?.defaultId ?? null) : null));
  const subagentDefaultId = useAgentPresets((s) => (projectId ? (s.byProject[projectId]?.subagentDefaultId ?? null) : null));
  const canvas = useWorkspaces((s) => isCanvas(s.workspaces.find((w) => w.id === s.activeId)));
  // Its Close gives the keyboard back to what opened it (the rail's Presets button), else to that button.
  const opener = useOpener();
  const panel = useRef<HTMLElement>(null);
  const close = () => {
    returnFocus(opener, panel.current) || returnFocus(document.querySelector<HTMLElement>("[data-presets-toggle]"), panel.current);
    closePresetsPanel();
  };

  useEffect(() => {
    if (projectId) void agentPresetsStore.getState().load(projectId);
  }, [projectId]);

  const body = !projectId ? (
    <EmptyState place="list">{t.noProject}</EmptyState>
  ) : status === "error" ? (
    <InlineProblem place="list" title={t.readFailed} next={t.readNext} />
  ) : status !== "ready" ? (
    <EmptyState place="list" grace>
      {t.reading}
    </EmptyState>
  ) : presets.length === 0 ? (
    // What presets are, in one line, and the way to make one.
    <div data-presets-empty className="flex flex-col items-center gap-2 px-3 py-4 text-center">
      <p className="text-xs text-dp-text-2">{t.what}</p>
      <Button type="button" variant="outline" size="sm" data-edit-presets onClick={editPresets}>
        <Settings2 data-icon="inline-start" />
        {p.edit}
      </Button>
    </div>
  ) : (
    <>
      <p className="px-1 pb-1 text-xs text-dp-text-3">{canvas ? p.dragHint : p.noCanvas}</p>
      <ul aria-label={t.list} className="flex flex-col">
        {presets.map((preset) => (
          <li key={preset.id}>
            <PanelRow preset={preset} isDefault={preset.id === defaultId} isSubagentDefault={preset.id === subagentDefaultId} canvas={canvas} />
          </li>
        ))}
      </ul>
    </>
  );

  return (
    <aside
      ref={panel}
      data-presets-panel
      aria-label={p.title}
      className="dp-glass-strong absolute z-30 flex w-84 flex-col overflow-hidden rounded-xl"
      style={{ right: LANE_RIGHT, top: LANE_TOP, maxHeight: `calc(100% - ${LANE_TOP + LANE_BOTTOM}px)` }}
    >
      {/* The header of the other panels: icon, title, then the actions, the close last. */}
      <header className="flex h-10 shrink-0 items-center gap-2 border-b border-dp-line px-3">
        <SlidersHorizontal className="size-4 shrink-0 text-dp-text-2" />
        <span className="shrink-0 text-sm font-medium">{p.title}</span>
        <div className="ml-auto flex shrink-0 items-center gap-1">
          <IconButton label={p.close} onClick={close}>
            <X />
          </IconButton>
        </div>
      </header>
      {/* A native scroller: the panel has only a max-height. */}
      <div className="min-h-0 flex-1 overflow-y-auto p-2">{body}</div>
      {/* The way to the section: under the list, or in the empty state, which says what presets are. */}
      {status === "ready" && presets.length > 0 && (
        <div className="shrink-0 border-t border-dp-line p-2">
          <Button type="button" variant="ghost" size="sm" data-edit-presets onClick={editPresets} className="w-full justify-start text-dp-text-2 hover:text-dp-text">
            <Settings2 data-icon="inline-start" />
            {p.edit}
          </Button>
        </div>
      )}
    </aside>
  );
}

/**
 * A preset of the panel: a press starts an agent from it, a drag onto the canvas starts it where it lands. Its name and
 * marks, then what it sets up. Without a canvas on screen it is greyed by its ink, the line over the list saying why.
 */
function PanelRow({ preset, isDefault, isSubagentDefault, canvas }: { preset: AgentPreset; isDefault: boolean; isSubagentDefault: boolean; canvas: boolean }) {
  const t = useMessages(agentPresetsMessages);
  const summary = [preset.model ? modelLabel(preset.model) : t.routerShort, ...presetCounts(preset, t.counts)].join(" · ");
  return (
    <button
      type="button"
      data-panel-preset={preset.id}
      aria-label={t.panel.start(preset.name)}
      aria-disabled={!canvas}
      draggable={canvas}
      onDragStart={(e) => startPresetDrag(e, preset.id, preset.name)}
      onDragEnd={endPresetDrag}
      onClick={() => canvas && void launchPresetAt(preset.id)}
      className={cn(
        "block w-full rounded-md px-2 py-1.5 text-left focus-visible:ring-2 focus-visible:ring-dp-accent/70 focus-visible:outline-none focus-visible:ring-inset",
        canvas ? "cursor-grab hover:bg-dp-hover active:cursor-grabbing" : "cursor-not-allowed",
      )}
    >
      <span className="flex items-center gap-2">
        <span className={cn("min-w-0 flex-1 truncate text-(length:--text-ui) leading-5", canvas ? "text-dp-text" : "text-dp-text-3")}>{preset.name}</span>
        <Marks isDefault={isDefault} isSubagentDefault={isSubagentDefault} />
      </span>
      <span className="block truncate text-xs text-dp-text-3">{summary}</span>
    </button>
  );
}
