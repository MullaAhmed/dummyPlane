import { messages } from "@/i18n";
import { installWorktreeCleanup } from "@/worktrees/cleanup/runner";
import { worktreeClearLeftParts } from "@/ipc/worktree";
import { appMessages } from "./messages";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { toast } from "sonner";
import { loadAgentsPanel } from "@/agents/agentsPanelState";
import { agentActivitySnapshot, agentUnheardSnapshot, onAgentActivity, onAgentBackground, onAgentUnheard, onAgentWithout, onAgentWorkplace } from "@/ipc/activity";
import { setUnheard } from "@/store/agentUnheard";
import { onAgentRam } from "@/ipc/agentRam";
import { onAgentSubagents } from "@/ipc/mcp";
import { onPtyExit, ptyList } from "@/ipc/pty";
import { installMcp } from "@/mcp/router";
import { installOutsideLinks } from "@/links/outsideLinks";
import { installChatTitles } from "@/agents/workLine";
import { forgetPrompted, installQuickNoteSeed } from "@/mcp/quickNoteSeed";
import { installSeenNotifications } from "@/notifications/seen";
import { connectNotifications, loadNotifications } from "@/notifications/store";
import { installMissionClock } from "@/mission/clock";
import { installFleetDecisions } from "@/mission/decisions";
import { installKeepAwake } from "@/mission/keepAwake";
import { installMissionEvents } from "@/mission/events";
import { installRedelivery } from "@/mission/redeliver";
import { installCloseWatch } from "@/mission/closeWatch";
import { installRestartWatch } from "@/mission/restartWatch";
import { installMissionRestore } from "@/mission/restore";
import { installSubagentNodes } from "@/nodes/subagent/sync";
import { keepWentWithout } from "@/nodes/wentWithout";
import { keepWorkplace } from "@/nodes/terminal/worktree";
import { forgetLivePty, setLivePtys } from "@/nodes/terminal/registry";
import { installAnsweredDialogs } from "@/agents/answeredDialogs";
import { installElsewhereLinks, loadElsewhereLinks } from "@/agents/elsewhere/links";
import { installFinishedStops } from "@/agents/finishedStop";
import { installManagerWords } from "@/agents/manager";
import { installFoldWatch } from "@/agents/foldWatch";
import { installHooksNotice } from "@/agents/hooksNotice";
import { installIdleStops } from "@/agents/idleStop";
import { installFollowWaiting } from "@/agents/followWaiting";
import { installPanelFold } from "@/agents/panelFold";
import { installOutputTabs } from "@/nodes/output/outputTabs";
import { installWaitingAlerts } from "@/shell/waitingAlert";
import { installFullAuto } from "@/agents/fullAutoStore";
import { installFullAutoModes } from "@/engine/fullAutoModes";
import { installAutonomy } from "@/autonomy/dispatch";
import { installSuggestionNews } from "@/suggestions/news";
import { installSuggestionWatch } from "@/suggestions/watch";
import { installFinishAlerts } from "@/shell/finishAlert";
import { installBoardDoneAlerts } from "@/shell/boardDoneAlert";
import { installModeWatcher } from "@/engine/chatModePicker";
import { installChatGroups } from "@/chat/chatGroups";
import { installChatNames } from "@/chat/chatNames";
import { installRoster } from "@/engine/roster";
import { followBrowserSwitch } from "@/engine/browser/access";
import { engineLink } from "@/engine/link";
import { installEnginePrefetch } from "@/engine/prefetch";
import { agentActivityStore } from "@/store/agentActivity";
import { agentRamStore } from "@/store/agentRam";
import { backgroundTasksStore } from "@/store/backgroundTasks";
import { subagentsStore } from "@/store/subagents";
import { terminalStatusStore } from "@/store/terminalStatus";
import { installCodexUsage } from "@/usage/codexUsage";
import { installGeminiUsage } from "@/usage/geminiUsage";
import { installUsage } from "@/usage/usageStore";
import { installCodexSessions } from "@/nodes/terminal/codexSessions";
import { installShellAgents } from "@/nodes/terminal/shellAgent";
import { installClaudeConversations } from "@/nodes/terminal/claudeSessions";
import { projectsStore, setForgetWorkspaces } from "@/store/projects";
import { saveBeforeClose } from "./close";
import { forgetWorkspaces } from "./forget";
import { loadThemeSettings } from "./theme";
import { loadArrangeLayout } from "./arrangeLayoutSetting";
import { loadMenuLayout } from "@/menus/menuLayout";
import { loadAutoArrange } from "./autoArrangeSetting";
import { loadSelectCopy } from "./selectCopySetting";
import { loadFollowWaiting } from "./followWaitingSetting";
import { loadFinishAlerts } from "./finishAlertsSetting";
import { loadCornerWidget } from "./cornerWidgetSetting";
import { installWidgetSync } from "@/widget/sync";
import { loadDefaultAgent } from "@/agents/defaultAgent";
import { loadFleetAgent } from "@/fleet/fleetAgent";
import { loadNativeNotifications } from "./nativeNotifications";
import { loadModelRouter } from "./modelRouterSetting";
import { installResetNotice } from "./resetNotice";
import { loadSubagentSettings } from "./subagentSettings";
import { loadUpdateSettings, startUpdateChecks } from "./updates";
import { syncWindowTitle } from "./windowTitle";

let booting: Promise<void> | undefined;

/**
 * Starts the app once (React's StrictMode runs effects twice in development).
 * Order matters: exits are listened to before any terminal starts, and running
 * sessions are known before any terminal node mounts.
 */
export function boot(): Promise<void> {
  booting ??= (async () => {
    // From the first moment: what the panel keeps is recorded, the saved list is read below.
    connectNotifications();
    // Before any setting is read or written: a list a write resets is said at once, once.
    installResetNotice();
    await loadThemeSettings();
    await loadUpdateSettings();
    await loadNativeNotifications();
    await loadFollowWaiting();
    await loadFinishAlerts();
    await loadCornerWidget();
    await loadAutoArrange();
    await loadSelectCopy();
    await loadArrangeLayout();
    await loadMenuLayout();
    await loadFleetAgent();
    await loadDefaultAgent();
    await loadSubagentSettings();
    await loadModelRouter();
    // Off at every start: the window shows what Rust holds, and follows it.
    await installFullAuto();
    installFullAutoModes();
    await loadAgentsPanel();
    await loadNotifications();
    // The links between agents of two canvases, before an agent's tool can read or make one.
    await loadElsewhereLinks();
    installElsewhereLinks();
    await onPtyExit(({ nodeId, exitCode }) => {
      forgetLivePty(nodeId);
      terminalStatusStore.getState().set(nodeId, { state: "exited", code: exitCode });
      agentActivityStore.getState().remove(nodeId);
      agentRamStore.getState().remove(nodeId);
      setUnheard(nodeId, null);
      forgetPrompted(nodeId);
    });
    // What each agent holds in memory, for its header's chip: one sample for all of them.
    await onAgentRam((samples) => agentRamStore.getState().apply(samples));
    // Listened to before the snapshot: no change can fall between the two.
    await onAgentActivity((event) => agentActivityStore.getState().apply(event));
    installAnsweredDialogs();
    // Claude terminals nothing is heard from say so on their card.
    await onAgentUnheard(({ nodeId, why }) => setUnheard(nodeId, why));
    for (const { nodeId, why } of (await agentUnheardSnapshot()) ?? []) setUnheard(nodeId, why);
    // The user's first prompt to an agent: its quick note stands beside it at once.
    await installQuickNoteSeed();
    installChatTitles();
    // And its words to one that it is the manager mark it so.
    await installManagerWords();
    await onAgentSubagents(({ nodeId, running }) => subagentsStore.getState().set(nodeId, running));
    // What each Claude turn left running behind it: an idle agent with a shell or a cron still going is not stopped.
    await onAgentBackground(({ nodeId, running }) => backgroundTasksStore.getState().set(nodeId, running));
    // What a launch went without, kept with its node for its report.
    await onAgentWithout(({ nodeId, ...without }) => keepWentWithout(nodeId, without));
    // The worktree each agent works in, for its foot.
    await onAgentWorkplace(keepWorkplace);
    const activity = await agentActivitySnapshot();
    agentActivityStore.getState().load(activity.activities);
    // What the sessions ran before this page loaded: the count is not lost on a reload.
    for (const { nodeId, running } of activity.subagents ?? []) subagentsStore.getState().set(nodeId, running);
    for (const { nodeId, running } of activity.background ?? []) backgroundTasksStore.getState().set(nodeId, running);
    await installSubagentNodes();
    if (!activity.hooksAvailable) toast.warning(messages(appMessages).hooksDown, { description: messages(appMessages).hooksDownWhy });
    await installMcp();
    await installUsage();
    await installCodexUsage();
    await installGeminiUsage();
    // A `/clear` or a `/resume` in a terminal's Claude: its next Resume takes up the conversation it shows.
    installClaudeConversations();
    await installCodexSessions();
    // An agent the user starts by hand in a Shell terminal makes it that agent's.
    await installShellAgents();
    installMissionEvents();
    // A sub-task dummyPlane had not typed before it restarted goes once its agent's terminal runs again.
    installRedelivery();
    // A mission member's restart, whoever asks for it: a full team it takes past Max agents is told, a failed one frees its seat.
    installRestartWatch();
    // A member that exits or whose terminal is closed frees its seat: the queue starts on it at once.
    installCloseWatch();
    installMissionClock();
    installKeepAwake();
    // Before the alerts: a Fleet's decision is a wait (a plan's go-ahead, Land, Clean up), and one already standing is no news.
    installFleetDecisions();
    // Before the alerts: the autonomous agents' waits the Decider answers are spared the user from the first.
    installAutonomy();
    installWaitingAlerts();
    // A suggestion filed (the repeat detector's, an agent's) is told in one quiet toast; each memory change is looked at for one.
    installSuggestionNews();
    installSuggestionWatch();
    installFollowWaiting();
    // The panel folds while the review, the git window, Code Studio or Notes is open (the saved panel setting is read above).
    installPanelFold();
    // An output shown large in a tab keeps its output's title, and goes with it.
    installOutputTabs();
    installFinishAlerts();
    // A board whose cards are all done, from here on: those already done say nothing.
    installBoardDoneAlerts();
    // What the user has seen is read: an agent they went back to, a board whose workspace is on screen.
    installSeenNotifications();
    // The corner widget, shown while the window is minimized, is handed what waits and what is unread from here on.
    installWidgetSync();
    // Worktrees: merged, unused ones and resting build output go by themselves (Settings › Worktrees); the first run on a project only looks.
    void installWorktreeCleanup();
    const live = await ptyList();
    setLivePtys(live);
    // Once the sessions alive in Rust are known: a finished agent still running after a webview reload stops too.
    installFinishedStops();
    // The finished sub-agents of the canvas on screen fold into their group's strip, and come out of it when they wait or work again.
    installFoldWatch();
    // And an agent idle past its time, with nothing running behind it, stops to free its memory; a message wakes it.
    installIdleStops();
    // Someone who turned every Claude hook off is told that dummyPlane's agents have them on.
    installHooksNotice();
    // The chats of the canvas say where they stand from the start, whether their node was shown or not.
    installRoster();
    // A chat has one name, its card's: a card renamed renames its thread in the engine.
    installChatNames();
    // And its group, its card's: the canvas's groups show in the engine's list and the Chat view's sidebar.
    installChatGroups();
    // A mode picked while a chat worked is sent once it rests, across restarts too.
    installModeWatcher();
    // The engine's browser is refused until its guard is told where the person turned it on.
    followBrowserSwitch(engineLink);
    // Likewise: a mission dummyPlane's restart stopped starts again with its Fleet or its Manager (a reload stops none).
    installMissionRestore(live);
    await getCurrentWindow().onCloseRequested(saveBeforeClose);
    setForgetWorkspaces(forgetWorkspaces);
    syncWindowTitle();
    await projectsStore.getState().init();
    // Once the projects are read: what copies of compiled Rust dependencies cut short by the app's closing left behind (past the hour, never through a link).
    void worktreeClearLeftParts(projectsStore.getState().projects.map((project) => project.path).filter(Boolean)).catch((error: unknown) => console.warn("left copies", error));
    // Links from outside (Windows, the browser extension): a project is open now, so a thread has a canvas to open on.
    void installOutsideLinks().catch((error: unknown) => console.warn("links from outside not heard", error));
    startUpdateChecks();
    // Once the app is up and at rest: this PC gets the engine in the background, so that the first chat finds it there.
    installEnginePrefetch();
  })();
  return booting;
}
