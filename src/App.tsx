import { lazy, Suspense, useEffect } from "react";
import { useStore } from "zustand";
import { boot } from "@/app/boot";
import { ArrangeLayoutMenu } from "@/agents/ArrangeLayoutMenu";
import { GroupAgentMenu } from "@/agents/GroupAgentMenu";
import { OtherAgentMenu } from "@/agents/OtherAgentMenu";
import { ConversationPicker } from "@/agents/ConversationPicker";
import { HomeThreadDialog } from "@/links/homeThreadDialog";
import { useKeepRunning } from "@/app/keepRunning";
import { ClosedCanvases } from "@/shell/ClosedCanvases";
import { GoToLine } from "@/studio/GoToLine";
import { KeepRunningNotice } from "@/shell/KeepRunningNotice";
import { QuitPrompt } from "@/studio/QuitPrompt";
import { Palette } from "@/commands/Palette";
import { LoopsDialog } from "@/loops/LoopsDialog";
import { LoopsIndicator } from "@/loops/LoopsIndicator";
import { SavePresetDialog } from "@/presets/SavePresetDialog";
import { appMessages } from "@/app/messages";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { usePendingConfirm } from "@/components/confirm";
import { QuietBoundary } from "@/components/ErrorBoundary";
import { HINT_DELAY_MS, TooltipProvider } from "@/components/ui/tooltip";
import { HomeScreen } from "@/home/HomeScreen";
import { approve, startWithout, takeBack } from "@/library/approve";
import { setupWaiting } from "@/library/ipc";
import { userActs } from "@/library/mine";
import { SetupActs } from "@/library/setup/acts";
import { SetupQuestionHost } from "@/library/setup/SetupQuestionHost";
import { SkillWaits, type ReadSkillWaits } from "@/skills/waiting";
import { LibraryHost } from "@/libraryPage/LibraryPage";
import { SettingsHost } from "@/settings/SettingsPage";
import { UserActs } from "@/settings/userActs";
import { AppToaster } from "@/shell/AppToaster";
import { ProjectView } from "@/shell/ProjectView";
import { StatusScreen } from "@/shell/StatusScreen";
import { TroubleshootingDialog } from "@/shell/TroubleshootingDialog";
import { UpdateDialog } from "@/shell/UpdateDialog";
import { ShortcutsDialog } from "@/commands/ShortcutsDialog";
import { closeShortcutsWindow, useShortcutsWindow } from "@/commands/shortcutsWindow";
import { AccountsDialog } from "@/accounts/AccountsDialog";
import { useMessages } from "@/i18n";
import { projectsStore, useProjects } from "@/store/projects";
import { usePalette } from "@/commands/paletteState";
import { accountsStore, useAccounts } from "@/accounts/store";
import { updatesStore, useUpdates } from "@/app/updates";
import { useStudio } from "@/studio/studioStore";
import { troubleshootStore, useTroubleshoot } from "@/shell/troubleshoot";
import { errorDetail } from "@/lib/errorToast";
import { freshStore } from "@/worktrees/fresh/freshStore";
import { SetupApproval } from "@/worktrees/fresh/SetupApproval";
import { installSelectCopy } from "@/app/selectCopySetting";
import { wearDiffLook } from "@/settings/diffLook";
import { loadTextSize } from "@/settings/textSize";

// With the code that makes the worktree and its chat: nothing the app needs before it is asked for.
const FreshChatDialog = lazy(() => import("@/worktrees/fresh/FreshChatDialog"));

/** Approving what others wrote is the user's alone: given here, where no agent tool leads (`SetupActs`). */
const setupActs: SetupActs = { approve, startWithout, takeBack };
/** For Library › Skills, which may not read the Library itself: which skills agents start without. */
const readSkillWaits: ReadSkillWaits = async (projectId) =>
  (await setupWaiting(projectId)).waits.filter((one) => one.what === "skill").map((one) => ({ path: one.path, held: one.held !== null }));

/** What asks each dialog again: read by its own boundary, never here, so App does not re-render on each. */
const usePaletteOpenings = () => usePalette((s) => s.openings);
const useAccountsOpen = () => useAccounts((s) => s.open);
const useQuitting = () => useStudio((s) => s.quitting);
const useTellingClose = () => useKeepRunning((s) => s.telling);
const useUpdateDialogOpen = () => useUpdates((s) => s.dialogOpen);
const useTroubleshootingOpen = () => useTroubleshoot((s) => s.open);
const useShortcutsOpen = () => useShortcutsWindow((s) => s.open);
const useFreshAsked = () => useStore(freshStore, (s) => s.shown);

/** A dialog that failed while open cannot close itself: its flag is cleared, so the next request is a change again. */
const closeAccounts = () => accountsStore.setState({ open: false });
const closeUpdate = () => updatesStore.setState({ dialogOpen: false });
const closeTroubleshooting = () => troubleshootStore.setState({ open: false });

/** The window of a new chat in a worktree, once it is asked for. */
function NewWorktreeChat() {
  return useFreshAsked() ? (
    <Suspense fallback={null}>
      <FreshChatDialog />
    </Suspense>
  ) : null;
}

export default function App() {
  const t = useMessages(appMessages);
  const view = useProjects((s) => s.view);
  const error = useProjects((s) => s.error);

  useEffect(() => {
    boot().catch((error: unknown) => {
      const message = error instanceof Error ? error.message : String(error);
      console.error("start failed", error);
      // The sentence is built where it shows, as for a failed read of the projects (projectsStore.init).
      projectsStore.setState({ view: "error", error: message });
    });
  }, []);
  // Text selected with the mouse in a chat is copied once let go (`@/app/selectCopySetting`).
  useEffect(() => installSelectCopy(), []);
  // Every diff wraps and takes its colours as Settings says (`@/settings/diffLook`).
  useEffect(() => wearDiffLook(), []);
  // Settings > Themes > "Text size".
  useEffect(() => void loadTextSize(), []);

  return (
    <TooltipProvider delayDuration={HINT_DELAY_MS}>
      {/* What the user changes in Settings is theirs: given here, where no agent tool leads (`UserActs`). */}
      <UserActs value={userActs}>
        <SetupActs value={setupActs}>
          <SkillWaits value={readSkillWaits}>
            {/* Settings opens from Home too, as its floating page: no setting waits for a project (the per-repo ones say so). */}
            {view === "home" && (
              <>
                <HomeScreen />
                <SettingsHost home />
                <LibraryHost />
              </>
            )}
            {view === "project" && <ProjectView />}
            <SetupQuestionHost />
          </SkillWaits>
        </SetupActs>
      </UserActs>
      {view === "loading" && <StatusScreen message={t.loading} />}
      {view === "error" && <StatusScreen failed message={t.startFailed} detail={errorDetail(error)} />}
      {/* A dialog that failed once shows nothing; it tries again the next time it is asked for (its key changes). */}
      <QuietBoundary scope="palette" useResetKey={usePaletteOpenings}>
        <Palette />
      </QuietBoundary>
      {/* Presets, loops and Go to line open from the palette (or its shortcuts): its next opening tries them again. */}
      <QuietBoundary scope="presets dialog" useResetKey={usePaletteOpenings}>
        <SavePresetDialog />
      </QuietBoundary>
      <QuietBoundary scope="accounts dialog" useResetKey={useAccountsOpen} onError={closeAccounts}>
        <AccountsDialog />
      </QuietBoundary>
      <QuietBoundary scope="loops" useResetKey={usePaletteOpenings}>
        <LoopsDialog />
        <LoopsIndicator />
      </QuietBoundary>
      {/* The layouts of a "Choose a layout" (a ring's Arrange, the palette's): its next opening tries it again. */}
      <QuietBoundary scope="arrange layouts" useResetKey={usePaletteOpenings}>
        <ArrangeLayoutMenu />
      </QuietBoundary>
      {/* The agents of a "Start another agent" (the canvas ring's wedge, the palette's): its next opening tries it again. */}
      <QuietBoundary scope="other agents" useResetKey={usePaletteOpenings}>
        <OtherAgentMenu />
      </QuietBoundary>
      {/* "Open a conversation" (the ＋ menu's, the palette's): its next opening tries it again. */}
      <QuietBoundary scope="open a conversation" useResetKey={usePaletteOpenings}>
        <ConversationPicker />
        <HomeThreadDialog />
        <ClosedCanvases />
      </QuietBoundary>
      {/* The agents of a group's "Add an agent" (the group ring's wedge, the palette's): its next opening tries it again. */}
      <QuietBoundary scope="group agents" useResetKey={usePaletteOpenings}>
        <GroupAgentMenu />
      </QuietBoundary>
      <QuietBoundary scope="go to line" useResetKey={usePaletteOpenings}>
        <GoToLine />
      </QuietBoundary>
      <QuietBoundary scope="unsaved files" useResetKey={useQuitting}>
        <QuitPrompt />
      </QuietBoundary>
      <QuietBoundary scope="closing notice" useResetKey={useTellingClose}>
        <KeepRunningNotice />
      </QuietBoundary>
      <QuietBoundary scope="update dialog" useResetKey={useUpdateDialogOpen} onError={closeUpdate}>
        <UpdateDialog />
      </QuietBoundary>
      <QuietBoundary scope="troubleshooting dialog" useResetKey={useTroubleshootingOpen} onError={closeTroubleshooting}>
        <TroubleshootingDialog />
      </QuietBoundary>
      <QuietBoundary scope="shortcuts window" useResetKey={useShortcutsOpen} onError={closeShortcutsWindow}>
        <ShortcutsDialog />
      </QuietBoundary>
      <QuietBoundary scope="confirmation dialog" useResetKey={usePendingConfirm}>
        <ConfirmDialog />
      </QuietBoundary>
      <QuietBoundary scope="worktree dialog" useResetKey={useFreshAsked}>
        <NewWorktreeChat />
        <SetupApproval />
      </QuietBoundary>
      <AppToaster />
    </TooltipProvider>
  );
}
