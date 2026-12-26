import { useState, type ComponentProps, type CSSProperties } from "react";
import { DOCK_TOP } from "./layout";
import { BookOpen, Code2, Library, Settings, Users } from "lucide-react";
import { PresetsButton } from "@/agentPresets/PresetsPanel";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Separator } from "@/components/ui/separator";
import { useMessages } from "@/i18n";
import { openLibrary, useLibraryTabOnScreen } from "@/libraryPage/libraryPageStore";
import { openMemory } from "@/memory/memoryStore";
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

/** The collaborative canvas, not built yet: its button opens a note beside it that says so. */
function CollaborateButton() {
  const t = useMessages(shellMessages).activityRail.collaborate;
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <RailButton data-collaborate label={t.button} active={open}>
          <Users />
        </RailButton>
      </PopoverTrigger>
      <PopoverContent side="left" align="start" sideOffset={12} data-rail-overlay="" aria-label={t.title} className="w-56">
        <p className="text-(length:--text-ui) font-medium">{t.title}</p>
        <p className="text-(length:--text-ui) text-dp-text-2">{t.soon}</p>
      </PopoverContent>
    </Popover>
  );
}

/** The rail on the right, a capsule (a radius of half its width): the activities. "Functions" comes with J8. */
export function ActivityRail() {
  const t = useMessages(shellMessages).activityRail;
  const studioLabel = useMessages(studioMessages).open;
  const inProject = useProjects((s) => s.activeId !== null);
  const codeOnScreen = useWorkspaces((s) => isCode(s.workspaces.find((w) => w.id === s.activeId)));
  const notesOnScreen = useWorkspaces((s) => isNotes(s.workspaces.find((w) => w.id === s.activeId)));
  const libraryOnScreen = useLibraryTabOnScreen();
  const settingsOnScreen = useSettingsTabOnScreen();
  return (
    <nav data-activity-rail="" style={{ "--dp-dock-top": `${DOCK_TOP}px` } as CSSProperties} className="dp-glass absolute z-30 flex -translate-y-1/2 flex-col items-center justify-center gap-0.5 p-1">
      <CollaborateButton />
      {/* The repo's agent presets: a pop-up beside its button, like the notifications' (agentPresets/PresetsPanel.tsx). */}
      <PresetsButton />
      <RailButton
        label={studioLabel}
        active={codeOnScreen}
        aria-current={codeOnScreen ? "page" : undefined}
        disabled={!inProject}
        onClick={() => void openCodeWorkspace()}
      >
        <Code2 />
      </RailButton>
      <RailButton label={t.memory} active={notesOnScreen} aria-current={notesOnScreen ? "page" : undefined} disabled={!inProject} onClick={() => openMemory()}>
        <BookOpen />
      </RailButton>
      <RailButton label={t.library} active={libraryOnScreen} aria-current={libraryOnScreen ? "page" : undefined} disabled={!inProject} onClick={() => openLibrary()}>
        <Library />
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
