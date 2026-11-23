import type { ComponentProps } from "react";
import { BookOpen, Code2, Settings, SlidersHorizontal, Users } from "lucide-react";
import { agentPresetsMessages } from "@/agentPresets/messages";
import { togglePresetsPanel, usePresetsPanel } from "@/agentPresets/presetsPanelState";
import { Separator } from "@/components/ui/separator";
import { useWorkspaceAgentCounts } from "@/agents/agentCounts";
import { setAgentsPanel, useAgentsPanel } from "@/agents/agentsPanelState";
import { useMessages } from "@/i18n";
import { openNotes } from "@/notes/notesStore";
import { NotificationsButton } from "@/notifications/NotificationPanel";
import { useSettingsTabOnScreen } from "@/settings/settingsStore";
import { useProjects } from "@/store/projects";
import { isCode, isNotes, useWorkspaces } from "@/store/workspaces";
import { studioMessages } from "@/studio/messages";
import { openCodeWorkspace } from "@/studio/navigate";
import { ToolButton } from "./buttons";
import { shellMessages } from "./messages";
import { SettingsMenu } from "./SettingsMenu";

/** A button of this rail: it sits at the window's right edge, so its hint opens to the left. */
function RailButton(props: ComponentProps<typeof ToolButton>) {
  return <ToolButton hintSide="left" {...props} />;
}

/** The rail on the right: the activities. "Functions" comes with J8. */
export function ActivityRail() {
  const t = useMessages(shellMessages).activityRail;
  const open = useAgentsPanel((s) => s.open);
  const { waiting } = useWorkspaceAgentCounts();
  const studioLabel = useMessages(studioMessages).open;
  const inProject = useProjects((s) => s.activeId !== null);
  const codeOnScreen = useWorkspaces((s) => isCode(s.workspaces.find((w) => w.id === s.activeId)));
  const notesOnScreen = useWorkspaces((s) => isNotes(s.workspaces.find((w) => w.id === s.activeId)));
  const settingsOnScreen = useSettingsTabOnScreen();
  const presetsOpen = usePresetsPanel((s) => s.open);
  const presetsLabel = useMessages(agentPresetsMessages).panel.title;
  return (
    <nav className="dp-glass absolute right-3 top-1/2 z-30 flex -translate-y-1/2 flex-col items-center gap-0.5 rounded-lg p-1">
      {/* Its name carries the pip's number: "Agents, 2 waiting" (WCAG 2.5.3 label in name). */}
      <RailButton toggle data-agents-toggle label={waiting > 0 ? t.agentsWaiting(waiting) : t.agents} active={open} onClick={() => setAgentsPanel(!open)}>
        <Users />
        {waiting > 0 && (
          <span
            data-pip
            className="absolute right-0.5 top-0.5 min-w-3.5 rounded-full bg-dp-wait px-1 font-mono text-xs font-medium leading-3.5 tabular-nums text-dp-on-wait"
          >
            {waiting}
          </span>
        )}
      </RailButton>
      {/* The repo's agent presets, in the lane in the Agents panel's place (agentPresets/presetsPanelState.ts). */}
      <RailButton toggle data-presets-toggle label={presetsLabel} active={presetsOpen} disabled={!inProject} onClick={togglePresetsPanel}>
        <SlidersHorizontal />
      </RailButton>
      <RailButton
        label={studioLabel}
        active={codeOnScreen}
        aria-current={codeOnScreen ? "page" : undefined}
        disabled={!inProject}
        onClick={() => void openCodeWorkspace()}
      >
        <Code2 />
      </RailButton>
      <RailButton label={t.notes} active={notesOnScreen} aria-current={notesOnScreen ? "page" : undefined} disabled={!inProject} onClick={openNotes}>
        <BookOpen />
      </RailButton>
      <NotificationsButton />
      <Separator className="my-1 bg-dp-line data-horizontal:w-6" />
      <SettingsMenu
        side="left"
        align="start"
        trigger={
          // Where the floating Settings page gives the keyboard back when what opened it is gone. Lit, as the Notes
          // button is, while the Settings tab is on screen.
          <RailButton data-settings-toggle label={t.settings} active={settingsOnScreen} aria-current={settingsOnScreen ? "page" : undefined}>
            <Settings />
          </RailButton>
        }
      />
    </nav>
  );
}
