import { useCallback, useEffect, useRef, useState } from "react";
import { Plus, Settings2, SlidersHorizontal, TriangleAlert, X } from "lucide-react";
import { agentsStore, isAvailable, useAgents } from "@/agents/agentsStore";
import { AGENTS } from "@/agents/catalog";
import { requestUi } from "@/commands/uiRequests";
import { EmptyState } from "@/components/EmptyState";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { InlineProblem } from "@/components/InlineProblem";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useMessages } from "@/i18n";
import { cn } from "@/lib/utils";
import { modelLabel } from "@/mission/router";
import { IconButton, ToolButton } from "@/shell/buttons";
import { CrashNotice } from "@/shell/CrashNotice";
import { useProjects } from "@/store/projects";
import { useActiveFolder } from "@/store/workspaceFolder";
import { isCanvas, useWorkspaces } from "@/store/workspaces";
import { createBlankPreset } from "./createPreset";
import { DefaultPresetPickers } from "./DefaultPresetPickers";
import { launchPresetAt } from "./launchPreset";
import { agentPresetsMessages } from "./messages";
import { Marks } from "./Marks";
import { presetCounts } from "./presetLists";
import { endPresetDrag, onPresetDropTaken, startPresetDrag } from "./presetDrag";
import { editPresets } from "./presetsPanelState";
import { showFreshPreset, showProposal, showTemplate } from "./presetsIntentStore";
import { useProposals } from "./proposals";
import { usePresetMissing } from "./presetMissing";
import { agentPresetsStore, useAgentPresets } from "./store";
import { TemplateMenu } from "./TemplateMenu";
import { AGENT_PRESET_TEMPLATES, type AgentPresetTemplate } from "./templates";
import type { AgentPreset } from "./types";

const NO_PRESETS: readonly AgentPreset[] = [];

/**
 * The right rail's Presets button and the pop-up it opens, beside it to its left as the Notifications bell's does
 * (the toasts lift clear of it): the repo's agent presets. Click one to start an agent from it, or drag it onto the
 * canvas to start it there; Default and Sub-agent default are marked. "New preset" and "New from template" make one and
 * open Settings on it, "Edit presets" opens Settings on the Agent presets section. It stands over the canvas and holds
 * no lane: nothing around it moves. While a preset is dragged it lets the pointer through (it stands over the canvas,
 * where the drop may land), and it goes once the canvas has taken the drop. An error stays inside it.
 * `templates`: what "New from template" offers, the registry's unless a test gives its own.
 */
export function PresetsButton({ templates = AGENT_PRESET_TEMPLATES }: { templates?: readonly AgentPresetTemplate[] }) {
  const t = useMessages(agentPresetsMessages);
  const projectId = useProjects((s) => s.activeId);
  const inProject = projectId !== null;
  const [open, setOpen] = useState(false);
  // Read before it opens: the keyboard then lands on the first preset at once, never on Close while the list is read
  // (Radix gives an empty pop-up's first button the focus). A read that failed is tried again when it opens.
  useEffect(() => {
    if (projectId) void agentPresetsStore.getState().load(projectId);
  }, [projectId]);
  // Closed by a choice (an agent started, Settings opened): the keyboard goes where the choice led, not back to the button.
  const leaving = useRef(false);
  const content = useRef<HTMLDivElement>(null);
  // A preset is being dragged out of it: it is still mounted (a drag whose source goes is cancelled), but it takes no
  // pointer and shows nothing, so a drop on the strip it covers reaches the canvas under it.
  const [dragging, setDragging] = useState(false);
  const dragTimer = useRef(0);
  const drag = useCallback((on: boolean) => {
    window.clearTimeout(dragTimer.current);
    // Not in the dragstart itself: a source that changes there can cancel the drag.
    if (on) dragTimer.current = window.setTimeout(() => setDragging(true), 0);
    else setDragging(false);
  }, []);
  const leave = useCallback(() => {
    leaving.current = true;
    drag(false);
    setOpen(false);
  }, [drag]);
  // A drop the canvas took starts the agent where it landed, and the pop-up goes at once: its source row goes with it,
  // so no dragend comes to say so.
  useEffect(() => onPresetDropTaken(leave), [leave]);
  useEffect(() => () => window.clearTimeout(dragTimer.current), []);
  // Whatever ends a drag shows the pop-up again; a press elsewhere closes it, as for the other pop-ups.
  useEffect(() => {
    if (!dragging) return;
    const end = () => setDragging(false);
    const events = ["dragend", "pointerdown"] as const;
    events.forEach((name) => window.addEventListener(name, end, true));
    return () => events.forEach((name) => window.removeEventListener(name, end, true));
  }, [dragging]);

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        leaving.current = false;
        drag(false);
        setOpen(next);
      }}
    >
      <PopoverTrigger asChild>
        <ToolButton hintSide="left" data-presets-toggle label={t.panel.title} active={open} disabled={!inProject}>
          <SlidersHorizontal />
        </ToolButton>
      </PopoverTrigger>
      {/* It opens beside its button, left of the activity rail, its top on the button's. */}
      <PopoverContent
        ref={content}
        data-presets-panel
        side="left"
        align="start"
        sideOffset={12}
        // The toasts lift clear of it (shell/toastLift.ts).
        data-rail-overlay=""
        data-dragging={dragging || undefined}
        aria-label={t.panel.title}
        className={cn("flex w-96 max-h-[min(36rem,var(--radix-popover-content-available-height))] flex-col overflow-hidden p-0", dragging && "pointer-events-none opacity-0")}
        // The keyboard starts on the first preset, so Tab and Enter work at once.
        onOpenAutoFocus={(event) => {
          const first = content.current?.querySelector<HTMLElement>("[data-panel-preset]");
          if (!first) return;
          event.preventDefault();
          first.focus();
        }}
        onCloseAutoFocus={(event) => {
          if (leaving.current) event.preventDefault();
        }}
      >
        <ErrorBoundary scope="presets panel" fallback={(error, retry) => <CrashNotice error={error} retry={retry} compact />}>
          <PresetsPanel templates={templates} onLeave={leave} onDrag={drag} onClose={() => setOpen(false)} />
        </ErrorBoundary>
      </PopoverContent>
    </Popover>
  );
}

/** The pop-up's content: its header, the list or what to do with none, and the way to make and edit presets. */
function PresetsPanel(props: { templates: readonly AgentPresetTemplate[]; onLeave: () => void; onDrag: (on: boolean) => void; onClose: () => void }) {
  const { templates, onLeave, onDrag, onClose } = props;
  const t = useMessages(agentPresetsMessages);
  const p = t.panel;
  const projectId = useProjects((s) => s.activeId);
  const status = useAgentPresets((s) => (projectId ? s.status[projectId] : undefined));
  const presets = useAgentPresets((s) => (projectId ? (s.byProject[projectId]?.presets ?? NO_PRESETS) : NO_PRESETS));
  const defaultId = useAgentPresets((s) => (projectId ? (s.byProject[projectId]?.defaultId ?? null) : null));
  const subagentDefaultId = useAgentPresets((s) => (projectId ? (s.byProject[projectId]?.subagentDefaultId ?? null) : null));
  // A canvas on screen takes a drag; a click starts on the last canvas shown, brought back, when the project has one.
  const canvas = useWorkspaces((s) => isCanvas(s.workspaces.find((w) => w.id === s.activeId)));
  const hasCanvas = useWorkspaces((s) => s.workspaces.some(isCanvas));
  const ready = projectId !== null && status === "ready";
  const proposals = useProposals(projectId);
  // A second press while the first still makes its preset would make another.
  const creating = useRef(false);

  useEffect(() => {
    if (projectId) void agentPresetsStore.getState().load(projectId);
  }, [projectId]);
  // Which CLIs are installed greys the rows of the others: looked for once, as the ＋ menu does when it opens.
  useEffect(() => {
    if (!agentsStore.getState().loaded) void agentsStore.getState().load().catch(() => undefined);
  }, []);

  /** A blank preset, then Settings on it with its name field ready to type: the pop-up goes, the keyboard with the page. */
  const newPreset = async () => {
    if (!projectId || creating.current) return;
    creating.current = true;
    try {
      const preset = await createBlankPreset(projectId);
      if (!preset) return;
      onLeave();
      showFreshPreset(projectId, preset.id);
    } finally {
      creating.current = false;
    }
  };
  /** A template: Settings on its dialog, what it sets up and what this PC lacks. Nothing is added until it is confirmed there. */
  const fromTemplate = (template: AgentPresetTemplate) => {
    if (!projectId) return;
    onLeave();
    showTemplate(projectId, template.id);
  };
  const edit = () => {
    onLeave();
    editPresets();
  };
  const actions = (empty: boolean) => (
    <div className={cn("flex flex-wrap items-center gap-1", empty && "justify-center")}>
      <Button
        type="button"
        variant={empty ? "outline" : "ghost"}
        size="sm"
        data-new-preset
        onClick={() => void newPreset()}
        className={cn(!empty && "text-dp-text-2 hover:text-dp-text")}
      >
        <Plus data-icon="inline-start" />
        {t.newPreset}
      </Button>
      <TemplateMenu templates={templates} onPick={fromTemplate} />
      <Button type="button" variant="ghost" size="sm" data-edit-presets onClick={edit} className="text-dp-text-2 hover:text-dp-text">
        <Settings2 data-icon="inline-start" />
        {p.edit}
      </Button>
    </div>
  );

  const body = !projectId ? (
    <EmptyState place="list">{t.noProject}</EmptyState>
  ) : status === "error" ? (
    <InlineProblem place="list" title={t.readFailed} next={t.readNext} />
  ) : status !== "ready" ? (
    <EmptyState place="list" grace>
      {t.reading}
    </EmptyState>
  ) : presets.length === 0 ? (
    // What presets are, in one line, and the ways to make one.
    <div data-presets-empty className="flex flex-col items-center gap-2 px-3 py-4 text-center">
      <p className="text-(length:--text-ui) leading-5 text-dp-text-2">{t.what}</p>
      {actions(true)}
    </div>
  ) : (
    <>
      <p className="px-1 pb-1 text-xs text-dp-text-3">{canvas ? p.dragHint : hasCanvas ? p.startOnLast : p.noCanvas}</p>
      <ul aria-label={t.list} className="flex flex-col">
        {presets.map((preset) => (
          <li key={preset.id}>
            <PanelRow
              preset={preset}
              isDefault={preset.id === defaultId}
              isSubagentDefault={preset.id === subagentDefaultId}
              canvas={hasCanvas}
              shown={canvas}
              onLaunched={onLeave}
              onLeave={onLeave}
              onDrag={onDrag}
            />
          </li>
        ))}
      </ul>
    </>
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* The header of the other panels: icon, title, then the close. Presets are made from the foot, the one way to add. */}
      <header className="flex h-10 shrink-0 items-center gap-2 border-b border-dp-line px-3">
        <SlidersHorizontal aria-hidden className="size-4 shrink-0 text-dp-text-2" />
        <span className="shrink-0 text-sm font-medium">{p.title}</span>
        <div className="ml-auto flex shrink-0 items-center gap-1">
          <IconButton label={p.close} data-close onClick={onClose}>
            <X />
          </IconButton>
        </div>
      </header>
      {/* Agents' proposals wait for the user's answer in Settings: one line, and Review opens the first. */}
      {projectId && proposals.length > 0 && (
        <div data-presets-proposals className="flex shrink-0 items-center gap-2 border-b border-dp-line px-3 py-2">
          <span className="min-w-0 flex-1 text-(length:--text-ui) leading-5 text-dp-text">{p.proposals(proposals.length)}</span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              onLeave();
              showProposal(projectId, proposals[0].id);
            }}
          >
            {t.proposals.review}
          </Button>
        </div>
      )}
      {/* The repo's two defaults, the section's own pickers, over the list. */}
      {ready && <DefaultPresetPickers projectId={projectId} className="shrink-0 border-b border-dp-line px-3 py-1" selectClassName="w-40" />}
      {/* A native scroller: the pop-up has only a max-height. */}
      <div className="min-h-0 flex-1 overflow-y-auto p-2">{body}</div>
      {/* The ways to make and edit presets: under the list, or in the empty state, which says what presets are. */}
      {ready && presets.length > 0 && (
        <div data-presets-footer className="shrink-0 border-t border-dp-line p-2">
          {actions(false)}
        </div>
      )}
    </div>
  );
}

/**
 * A preset of the pop-up: a press starts an agent from it and the pop-up goes once it has (`onLaunched`); a drag onto
 * the canvas starts it where it lands (`presetDrag.ts`), the pop-up letting the pointer through meanwhile (`onDrag`).
 * Its name and marks, then what it sets up. Without a canvas in the project it is
 * greyed by its ink, the line over the list saying why.
 */
function PanelRow(props: {
  preset: AgentPreset;
  isDefault: boolean;
  isSubagentDefault: boolean;
  /** The project has a canvas to start it on, shown or not. */
  canvas: boolean;
  /** A canvas is on screen: a drag may land on it. */
  shown: boolean;
  onLaunched: () => void;
  onLeave: () => void;
  onDrag: (on: boolean) => void;
}) {
  const { preset } = props;
  const t = useMessages(agentPresetsMessages);
  const meta = AGENTS[preset.agent];
  // Before the agents are known nothing is greyed (the panel looks for them as it opens).
  const installed = useAgents((s) => !s.loaded || isAvailable(s.agents, preset.agent));
  const canvas = props.canvas && installed;
  const summary = [preset.model ? modelLabel(preset.model) : t.routerShort, ...presetCounts(preset, t.counts)].join(" · ");
  // What a start from it here would go without, as the Settings section reads it: a plugin this PC lacks is marked, not found out after.
  const missing = usePresetMissing(useActiveFolder().folder, installed ? preset : undefined);
  return (
    <div className="flex items-start gap-1">
      <button
        type="button"
        data-panel-preset={preset.id}
        aria-label={t.panel.start(preset.name)}
        aria-disabled={!canvas}
        draggable={canvas && props.shown}
        onDragStart={(e) => {
          startPresetDrag(e, preset.id, preset.name);
          props.onDrag(true);
        }}
        onDragEnd={() => {
          endPresetDrag();
          props.onDrag(false);
        }}
        onClick={() => {
          if (canvas) void launchPresetAt(preset.id).then((node) => node && props.onLaunched());
        }}
        className={cn(
          "block min-w-0 flex-1 rounded-md px-2 py-1.5 text-left focus-visible:ring-2 focus-visible:ring-dp-accent/70 focus-visible:outline-none focus-visible:ring-inset",
          canvas ? "cursor-grab hover:bg-dp-hover active:cursor-grabbing" : "cursor-not-allowed",
        )}
      >
        <span className="flex items-center gap-2">
          {/* The CLI the preset runs on, by its mark: the start button says nothing of it otherwise. */}
          <meta.Icon data-preset-agent={preset.agent} aria-hidden tone={installed ? "auto" : "ink"} className="size-3.5 shrink-0" />
          {/* The name has the first line whole and is cut last, at the edge: the marks are on the line under it. */}
          <span title={preset.name} className={cn("min-w-0 flex-1 truncate text-(length:--text-ui) leading-5", canvas ? "text-dp-text" : "text-dp-text-3")}>
            {preset.name}
          </span>
        </span>
        <span className="flex items-center gap-1.5 text-xs text-dp-text-3">
          <span data-preset-summary className="min-w-0 truncate">
            {installed ? summary : t.panel.notInstalled(meta.label)}
          </span>
          <Marks isDefault={props.isDefault} isSubagentDefault={props.isSubagentDefault} />
          {missing && missing.length > 0 && (
            <span data-preset-missing title={missing.map((item) => item.name).join(", ")} className="flex shrink-0 items-center gap-1 text-dp-text-2">
              <TriangleAlert aria-hidden className="size-3 text-dp-wait" />
              {t.missing.count(missing.length)}
            </span>
          )}
        </span>
      </button>
      {!installed && (
        // Beside the greyed row, not in it: a button cannot hold one. The ＋ menu's own install step shows the command before it runs.
        <Button
          type="button"
          variant="outline"
          size="xs"
          data-install-agent={preset.agent}
          aria-label={t.panel.installLabel(meta.label)}
          onClick={() => {
            props.onLeave();
            requestUi({ kind: "agentMenu", view: { install: preset.agent } });
          }}
          className="mt-1.5 shrink-0 px-2 font-normal"
        >
          {t.panel.install}
        </Button>
      )}
    </div>
  );
}
