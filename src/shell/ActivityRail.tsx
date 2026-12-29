import { useEffect, useState, type ComponentProps, type CSSProperties } from "react";
import { DOCK_TOP } from "./layout";
import { BookOpen, CircleDot, Code2, GitPullRequest, Library, Settings, Users } from "lucide-react";
import { PresetsButton } from "@/agentPresets/PresetsPanel";
import { openPageScreen, useChatView, type PageScreen } from "@/chat/chatViewStore";
import { CHAT_VIEW } from "@/chat/client/switch";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Separator } from "@/components/ui/separator";
import { useMessages } from "@/i18n";
import { chatClientAvailable } from "@/ipc/chatClient";
import { openLibrary, useLibraryTabOnScreen } from "@/libraryPage/libraryPageStore";
import { openMemory } from "@/memory/memoryStore";
import { NotificationsButton } from "@/notifications/NotificationPanel";
import { closeSettings, useSettingsTabOnScreen } from "@/settings/settingsStore";
import { useProjects } from "@/store/projects";
import { isCanvas, isCode, isNotes, useWorkspaces, workspacesStore } from "@/store/workspaces";
import { studioMessages } from "@/studio/messages";
import { openCodeWorkspace } from "@/studio/navigate";
import { ToolButton } from "./buttons";
import { shellMessages } from "./messages";
import { SettingsMenu } from "./SettingsMenu";

/** A button of this rail: it sits at the window's right edge, so its hint opens to the left. */
function RailButton(props: ComponentProps<typeof ToolButton>) {
  return <ToolButton hintSide="left" {...props} />;
}

/** Shows the Chat view's `screen`: it stands over a canvas, so from another tab the last canvas is taken first. */
function openScreen(screen: PageScreen) {
  const { workspaces, activeId, lastCanvasId, select } = workspacesStore.getState();
  if (!isCanvas(workspaces.find((w) => w.id === activeId))) {
    const canvas = workspaces.find((w) => w.id === lastCanvasId) ?? workspaces.find(isCanvas);
    if (!canvas) return;
    select(canvas.id);
  }
  closeSettings();
  openPageScreen(screen);
}

/**
 * The project's pull requests and issues, which the Chat view's page draws (the list's foot had them): two buttons, lit
 * while the page is on one. Not drawn where the app has no such page.
 */
function PageButtons({ disabled }: { disabled: boolean }) {
  const t = useMessages(shellMessages).activityRail;
  const open = useChatView((s) => s.open);
  const path = useChatView((s) => s.path);
  const canvas = useWorkspaces((s) => isCanvas(s.workspaces.find((w) => w.id === s.activeId)));
  const [there, setThere] = useState(CHAT_VIEW === "client");
  useEffect(() => {
    if (CHAT_VIEW === "client") void chatClientAvailable().then((built) => built === false && setThere(false), (error: unknown) => console.warn("the chat page is not known to be built", error));
  }, []);
  if (!there) return null;
  const screens = [
    { screen: "/pull-requests", label: t.pullRequests, icon: <GitPullRequest /> },
    { screen: "/issues", label: t.issues, icon: <CircleDot /> },
  ] as const;
  return screens.map(({ screen, label, icon }) => {
    const on = open && canvas && (path === screen || Boolean(path?.startsWith(`${screen}/`)));
    return (
      <RailButton key={screen} label={label} active={on} aria-current={on ? "page" : undefined} disabled={disabled} onClick={() => openScreen(screen)}>
        {icon}
      </RailButton>
    );
  });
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
      <PageButtons disabled={!inProject} />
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
