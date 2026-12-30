import { Suspense, useEffect, useRef, type CSSProperties, type ReactNode, type RefCallback } from "react";
import { Presence } from "radix-ui/internal";
import { ErrorBoundary, QuietBoundary } from "@/components/ErrorBoundary";
import { AgentsPanel } from "@/agents/AgentsPanel";
import { Button } from "@/components/ui/button";
import { useAgentsPanel } from "@/agents/agentsPanelState";
import { useMessages } from "@/i18n";
import { agentsStore } from "@/agents/agentsStore";
import { LinkMode } from "@/agents/LinkMode";
import { Notes } from "@/notes/Notes";
import { RadialMenu } from "@/radial/RadialMenu";
import { GitWindow } from "@/git/GitWindow";
import { OutputWorkspace } from "@/nodes/output/OutputWorkspace";
import { ReviewPanel } from "@/review/ReviewPanel";
import { PlacementGhost } from "@/agents/PlacementGhost";
import { useProjects } from "@/store/projects";
import { useWorkspaces, workspacesStore } from "@/store/workspaces";
import { LibraryWorkspace } from "@/libraryPage/LibraryPage";
import { UsageWorkspace } from "@/usagePage/UsagePage";
import { SettingsHost, SettingsWorkspace } from "@/settings/SettingsPage";
import { useSettingsPage } from "@/settings/settingsStore";
import { ChatWorkspace } from "@/chat/ChatWorkspace";
import { ChatClientWorkspace } from "@/chat/client/ChatClientWorkspace";
import { ChatGround } from "@/chat/client/ChatGround";
import { ChatVeil } from "@/chat/client/ChatVeil";
import { CHAT_VIEW } from "@/chat/client/switch";
import { useChatOnScreen } from "@/chat/chatViewStore";
import { AddToChatMenu } from "@/chat/terminal/AddToChatMenu";
import { ViewSwitch } from "@/chat/ViewSwitch";
import { ActivityRail } from "./ActivityRail";
import { CanvasLayer } from "./CanvasLayer";
import { CommandBar } from "./CommandBar";
import { CrashNotice } from "./CrashNotice";
import { GitChip } from "./GitChip";
import { BOTTOM_GUTTER, DOCK_RIGHT, DOCK_TOP, GIT_CHIP_BOTTOM, LANE_RIGHT, LANE_TOP, TOP_ROW_HEIGHT } from "./layout";
import { ModeExit } from "./ModeExit";
import { ProjectDialogs } from "./ProjectDialogs";
import { ProjectPicker } from "./ProjectPicker";
import { SearchField } from "./SearchField";
import { TitleBar } from "./TitleBar";
import { ToolRail } from "./ToolRail";
import { UpdateChip } from "./UpdateDialog";
import { UsageMeter } from "./UsageMeter";
import { WaitingElsewhere } from "./WaitingElsewhere";
import { WaitingNotice } from "./WaitingNotice";
import { WorkingCount } from "./WorkingCount";
import { WorkspaceTabs } from "./WorkspaceTabs";
import { shellMessages } from "./messages";
import { PanelSkeleton } from "./PanelSkeleton";
import { CENTRED, CENTRED_PANE } from "./StatusScreen";
import { ZoomControl } from "./ZoomControl";
import { errorDetail } from "@/lib/errorToast";
import { lazyAhead } from "@/lib/lazyAhead";
import { cn } from "@/lib/utils";

// CodeMirror and its languages load once the app is at rest, or with an opening before that, not with the application.
const CodeWorkspace = lazyAhead(() => import("@/studio/CodeWorkspace").then((m) => ({ default: m.CodeWorkspace })));
const MemoryWorkspace = lazyAhead(() => import("@/memory/MemoryWorkspace"));

const useActiveWorkspace = () => useWorkspaces((s) => s.activeId);

const SCOPES = { canvas: "canvas", code: "code workspace", notes: "notes workspace", settings: "settings workspace", library: "library workspace", usage: "usage workspace", output: "output tab" } as const;

/**
 * The command band's height (the bar, which grows with the field's lines), published as `--dp-bottom-band` for the
 * waiting notice, which rises above it where the two would meet. On the notice's own holder, never on the view: every
 * element under a variable that changes is styled anew, the canvas's thousands with it.
 */
const publishBand: RefCallback<HTMLDivElement> = (band) => {
  const view = band?.parentElement?.querySelector<HTMLElement>("[data-waiting-place]");
  if (!band || !view) return;
  const publish = () => view.style.setProperty("--dp-bottom-band", `${band.offsetHeight}px`);
  publish();
  if (typeof ResizeObserver === "undefined") return () => view.style.removeProperty("--dp-bottom-band");
  const observer = new ResizeObserver(publish);
  observer.observe(band);
  return () => {
    observer.disconnect();
    view.style.removeProperty("--dp-bottom-band");
  };
};

/** A workspace's own, in the middle of the work area. */
function workspaceCrash(error: Error, retry: () => void) {
  return (
    <div className="absolute inset-0 px-6 pb-6" style={{ paddingTop: TOP_ROW_HEIGHT + 32 }}>
      <CrashNotice error={error} retry={retry} />
    </div>
  );
}

/** A floating panel's error, where the panels open: in the right lane, on the layer above it. */
function panelCrash(error: Error, retry: () => void) {
  return (
    <div className="absolute z-40 w-84" style={{ right: LANE_RIGHT, top: LANE_TOP }}>
      <CrashNotice error={error} retry={retry} compact />
    </div>
  );
}

/**
 * What fills the docked frame, between the bar and the rail (`./layout.ts`, Docked): every view that covers the canvas (the
 * Chat view, the Code page, the Library, Usage, Memory, Settings, an output's tab). One pane, edge to edge, its columns parted
 * by hairlines. index.css places every frame by `data-dock-frame`; `name` is its own attribute, for what one view alone
 * needs. Closed, it stays drawn while it leaves (index.css, dp-dock-out), as the bars float again.
 */
function DockFrame({ name, open, children }: { name: `data-${string}-frame`; open: boolean; children: ReactNode }) {
  return (
    <Presence.Root present={open}>
      <div {...{ [name]: "" }} data-dock-frame="" data-state={open ? "open" : "closed"} inert={!open} style={{ "--dp-dock-top": `${DOCK_TOP}px`, "--dp-dock-right": `${DOCK_RIGHT}px` } as CSSProperties} className="dp-glass-strong">
        {children}
      </div>
    </Presence.Root>
  );
}

/**
 * The open project: the canvas fills the window, under the
 * glass bar; everything else floats on it.
 */
export function ProjectView() {
  const t = useMessages(shellMessages);
  const status = useWorkspaces((s) => s.status);
  const error = useWorkspaces((s) => s.error);
  const activeId = useWorkspaces((s) => s.activeId);
  const kind = useWorkspaces((s) => s.workspaces.find((w) => w.id === s.activeId)?.kind ?? "canvas");
  const outputId = useWorkspaces((s) => s.workspaces.find((w) => w.id === s.activeId)?.output?.nodeId);
  const projectId = useProjects((s) => s.activeId);
  const canvas = kind === "canvas";
  const code = kind === "code";
  const library = kind === "library";
  const usage = kind === "usage";
  // The output of the tab last shown: its frame keeps drawing it while it leaves.
  const lastOutput = useRef<string | undefined>(undefined);
  if (outputId !== undefined) lastOutput.current = outputId;
  // The floating Settings page takes the whole work area, as the Notes page does, the canvas's floating bars' places
  // too: they hide while it is open, kept mounted (the command bar keeps a draft being written). The Settings tab is a
  // workspace of its own, without them.
  const settingsOpen = useSettingsPage((s) => s.open);
  // The chat view covers the canvas the same way: its bars hide, kept mounted.
  const chat = useChatOnScreen();
  const covered = settingsOpen || chat.open;
  const panelOpen = useAgentsPanel((s) => s.open);

  useEffect(() => {
    void agentsStore.getState().load();
  }, []);

  // A project whose canvases are not read yet (or could not be) is a full screen too.
  const ready = status === "ready" && Boolean(activeId);

  return (
    // Docked over every view that covers the canvas: the bar and the rail stand as an app's frame, the page fills the rest
    // (`./layout.ts`). The bar floats over the canvas alone.
    // An attribute, never a variable: one here would style the whole canvas anew (rootVariables.test.ts).
    <div data-docked={chat.open ? "chat" : ready && canvas && !settingsOpen ? undefined : ""} className="dp-ambient relative h-screen w-screen overflow-hidden">
      {ready && activeId ? (
        <>
          <CanvasLayer chatOpen={chat.open} fallback={workspaceCrash} />
          {canvas && !covered && <ToolRail />}
          <DockFrame name="data-memory-frame" open={kind === "notes"}>
            <ErrorBoundary key={activeId} scope={SCOPES.notes} fallback={workspaceCrash}>
              {projectId && (
                <Suspense fallback={<PanelSkeleton label={t.loading} />}>
                  <MemoryWorkspace projectId={projectId} />
                </Suspense>
              )}
            </ErrorBoundary>
          </DockFrame>
          <DockFrame name="data-settings-frame" open={kind === "settings"}>
            <ErrorBoundary key={activeId} scope={SCOPES.settings} fallback={workspaceCrash}>
              <SettingsWorkspace />
            </ErrorBoundary>
          </DockFrame>
          <DockFrame name="data-output-frame" open={kind === "output"}>
            <ErrorBoundary key={lastOutput.current} scope={SCOPES.output} fallback={workspaceCrash}>
              {lastOutput.current !== undefined && <OutputWorkspace nodeId={lastOutput.current} />}
            </ErrorBoundary>
          </DockFrame>
          <DockFrame name="data-code-frame" open={code}>
            <ErrorBoundary scope={SCOPES.code} fallback={workspaceCrash}>
              <Suspense fallback={<PanelSkeleton label={t.loading} />}>
                <CodeWorkspace />
              </Suspense>
            </ErrorBoundary>
          </DockFrame>
          <DockFrame name="data-library-frame" open={library}>
            <ErrorBoundary scope={SCOPES.library} fallback={workspaceCrash}>
              <LibraryWorkspace />
            </ErrorBoundary>
          </DockFrame>
          <DockFrame name="data-usage-frame" open={usage}>
            <ErrorBoundary scope={SCOPES.usage} fallback={workspaceCrash}>
              <UsageWorkspace />
            </ErrorBoundary>
          </DockFrame>
          {/* Before the frame, the rail and the bar: each lies clear on it (index.css, `[data-chat-ground]`). */}
          <ChatGround open={chat.open} />
          <ChatVeil open={chat.open} />
          <DockFrame name="data-chat-frame" open={chat.open}>
            <ErrorBoundary scope="chat view" fallback={panelCrash}>
              {CHAT_VIEW === "client" ? <ChatClientWorkspace nodeId={chat.nodeId} /> : <ChatWorkspace nodeId={chat.nodeId} />}
            </ErrorBoundary>
          </DockFrame>
          <ActivityRail />
          {/* Closed, it stays drawn while its exit runs (lib/panelMotion.ts); asked for again, a failed one tries again. */}
          <ErrorBoundary scope="agents panel" resetKey={panelOpen} fallback={(error, retry) => panelOpen && panelCrash(error, retry)}>
            <Presence.Root present={panelOpen}>
              <AgentsPanel />
            </Presence.Root>
          </ErrorBoundary>
          <div data-waiting-place="" className="contents">
            <WaitingNotice away={chat.open} />
          </div>
          {/* The canvas's floating bars: the code, notes and settings workspaces and an output's tab have their own. */}
          {canvas && (
            <>
              {/* One gutter from the bottom and the side (`layout.ts`): the foot of the corner's stack, in the command band. */}
              <div hidden={covered} style={{ bottom: GIT_CHIP_BOTTOM, left: BOTTOM_GUTTER }} className="absolute z-30">
                <GitChip />
              </div>
              <div ref={publishBand} hidden={covered} data-bottom-band className="pointer-events-none absolute inset-x-0 bottom-3 z-30 flex flex-col items-center gap-2">
                <CommandBar />
              </div>
              <div hidden={covered} className="absolute bottom-3 right-3 z-30">
                <ZoomControl />
              </div>
              <PlacementGhost />
              <LinkMode />
              <RadialMenu />
            </>
          )}
          <AddToChatMenu />
          <ModeExit />
          <ErrorBoundary scope="review" fallback={panelCrash}>
            <ReviewPanel />
            <GitWindow />
          </ErrorBoundary>
          <ErrorBoundary scope="notes" fallback={panelCrash}>
            <Notes />
          </ErrorBoundary>
          <ErrorBoundary scope="settings" fallback={panelCrash}>
            <SettingsHost />
          </ErrorBoundary>
        </>
      ) : (
        <div className={cn(CENTRED, "absolute inset-x-0 bottom-0")} style={{ top: DOCK_TOP }}>
          {status === "error" ? (
            // What failed in the app's words, the error's own text under it, as on the start-up error screen.
            <div role="alert" className={CENTRED_PANE}>
              <p className="text-base font-medium text-dp-text">{t.projectView.loadFailed}</p>
              {errorDetail(error) && <p className="font-mono text-xs break-words text-dp-text-2">{errorDetail(error)}</p>}
              {/* The same read again, from the start: the loading line stands until it answers. */}
              <Button variant="outline" size="sm" onClick={() => projectId && void workspacesStore.getState().load(projectId)}>
                {t.projectView.retry}
              </Button>
            </div>
          ) : (
            <p className="dp-glass-strong rounded-xl px-8 py-4 text-sm text-dp-text-2">{t.loading}</p>
          )}
        </div>
      )}
      {/* The one floating bar, the workspace tabs in it: the canvas shows round it. */}
      <div className="pointer-events-none absolute inset-x-0 top-0 z-30">
        <TitleBar
          leading={
            <>
              <ProjectPicker />
              {/* The agents waiting in the other projects: a question asked where the user is not. */}
              <WaitingElsewhere />
            </>
          }
          tabs={<WorkspaceTabs />}
          center={<SearchField />}
          trailing={
            <>
              <ViewSwitch />
              <UpdateChip />
              {/* Another workspace or project tries a failed meter again. */}
              <QuietBoundary scope="usage" useResetKey={useActiveWorkspace}>
                <UsageMeter />
              </QuietBoundary>
              <WorkingCount />
            </>
          }
        />
      </div>
      <ProjectDialogs />
    </div>
  );
}
