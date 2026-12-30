import { messages } from "@/i18n";
import { installWorktreeCleanup } from "@/worktrees/cleanup/runner";
import { worktreeClearLeftParts } from "@/ipc/worktree";
import { appMessages } from "./messages";
import { getCurrentWindow } from "@/host";
import { toast } from "sonner";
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
import { connectNotifications } from "@/notifications/store";
import { installMissionClock } from "@/mission/clock";
import { installFleetDecisions } from "@/mission/decisions";
import { installKeepAwake } from "@/mission/keepAwake";
import { installWebAccess } from "@/webAccess/store";
import { installLeader } from "@/leader/install";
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
import { installElsewhereLinks } from "@/agents/elsewhere/links";
import { installFinishedStops } from "@/agents/finishedStop";
import { installManagerWords } from "@/agents/manager";
import { installFoldWatch } from "@/agents/foldWatch";
import { installHooksNotice } from "@/agents/hooksNotice";
import { installIdleStops } from "@/agents/idleStop";
import { installReportedEnds } from "@/agents/reportedEnd";
import { installFollowWaiting } from "@/agents/followWaiting";
import { installPanelFold } from "@/agents/panelFold";
import { installOutputTabs } from "@/nodes/output/outputTabs";
import { installWaitingAlerts } from "@/shell/waitingAlert";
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
import { followThreadSelections } from "@/engine/threadSelection";
import { installGoneCards } from "@/engine/goneCards";
import { followBrowserSwitch } from "@/engine/browser/access";
import { engineLink } from "@/engine/link";
import { installEnginePrefetch } from "@/engine/prefetch";
import { agentActivityStore } from "@/store/agentActivity";
import { agentRamStore } from "@/store/agentRam";
import { backgroundTasksStore } from "@/store/backgroundTasks";
import { subagentsStore } from "@/store/subagents";
import { terminalStatusStore } from "@/store/terminalStatus";
import { installCodexUsage } from "@/usage/codexUsage";
import { followEngineUsage } from "@/usage/engineUsage";
import { installGeminiUsage } from "@/usage/geminiUsage";
import { installUsage } from "@/usage/usageStore";
import { installCodexSessions } from "@/nodes/terminal/codexSessions";
import { installShellAgents } from "@/nodes/terminal/shellAgent";
import { installClaudeConversations } from "@/nodes/terminal/claudeSessions";
import { installInStep } from "@/lib/inStep";
import { installWindowSeen } from "@/lib/windowSeen";
import { fetchScreensAhead } from "@/lib/lazyAhead";
import { projectsStore, setForgetWorkspaces } from "@/store/projects";
import { isCanvas, workspacesStore } from "@/store/workspaces";
import { loadScene } from "@/canvas/sceneCache";
import { loadBootSettings } from "./bootSettings";
import { saveBeforeClose } from "./close";
import { installBringBack } from "./bringBack";
import { startEngineEarly } from "@/engine/early";
import { forgetWorkspaces } from "./forget";
import { installWidgetSync } from "@/widget/sync";
import { installResetNotice } from "./resetNotice";
import { startUpdateChecks } from "./updates";
import { syncWindowTitle } from "./windowTitle";

let booting: Promise<void> | undefined;

/** Hears what Rust says of the agents, from before any of them starts: every listener asked for at once. */
async function listenToAgents(): Promise<void> {
  await Promise.all([
    onPtyExit(({ nodeId, exitCode }) => {
      forgetLivePty(nodeId);
      terminalStatusStore.getState().set(nodeId, { state: "exited", code: exitCode });
      agentActivityStore.getState().remove(nodeId);
      agentRamStore.getState().remove(nodeId);
      setUnheard(nodeId, null);
      forgetPrompted(nodeId);
    }),
    // What each agent holds in memory, for its header's chip: one sample for all of them.
    onAgentRam((samples) => agentRamStore.getState().apply(samples)),
    onAgentActivity((event) => agentActivityStore.getState().apply(event)),
    // Claude terminals nothing is heard from say so on their card.
    onAgentUnheard(({ nodeId, why }) => setUnheard(nodeId, why)),
    // The user's first prompt to an agent: its quick note stands beside it at once.
    installQuickNoteSeed(),
    // And its words to one that it is the manager mark it so.
    installManagerWords(),
    onAgentSubagents(({ nodeId, running }) => subagentsStore.getState().set(nodeId, running)),
    // What each Claude turn left running behind it: an idle agent with a shell or a cron still going is not stopped.
    onAgentBackground(({ nodeId, running }) => backgroundTasksStore.getState().set(nodeId, running)),
    // What a launch went without, kept with its node for its report.
    onAgentWithout(({ nodeId, ...without }) => keepWentWithout(nodeId, without)),
    // The worktree each agent works in, for its foot.
    onAgentWorkplace(keepWorkplace),
  ]);
}

/** What the sessions ran before this page loaded: neither their state nor their counts are lost on a reload. */
function takeActivity(activity: Awaited<ReturnType<typeof agentActivitySnapshot>>) {
  agentActivityStore.getState().load(activity.activities);
  for (const { nodeId, running } of activity.subagents ?? []) subagentsStore.getState().set(nodeId, running);
  for (const { nodeId, running } of activity.background ?? []) backgroundTasksStore.getState().set(nodeId, running);
  if (!activity.hooksAvailable) toast.warning(messages(appMessages).hooksDown, { description: messages(appMessages).hooksDownWhy });
}

/** The scene of the canvas a project opens on is read as soon as its tab is known, while the window around it is drawn. */
function readSceneAhead() {
  workspacesStore.subscribe((s, previous) => {
    if (s.status !== "ready" || previous.status === "ready") return;
    const active = s.workspaces.find((w) => w.id === s.activeId);
    // A read that fails is not kept: the canvas reads anew, and says why.
    if (isCanvas(active)) void loadScene(active.id).catch(() => undefined);
  });
}

/**
 * Starts the app once (React's StrictMode runs effects twice in development).
 * Order matters: exits are listened to before any terminal starts, and running
 * sessions are known before any terminal node mounts.
 */
export function boot(): Promise<void> {
  booting ??= (async () => {
    startEngineEarly();
    // From the first moment: what the panel keeps is recorded, the saved list is read below.
    connectNotifications();
    // Before any setting is read or written: a list a write resets is said at once, once.
    installResetNotice();
    // The marks of agents at work and waiting step together.
    installInStep();
    // What only feeds the screen rests while the window is minimized.
    void installWindowSeen().catch((error: unknown) => console.warn("a minimized window is not known", error));
    // Asked for together, as the listeners below: a start waits for the slowest of them, not for their sum.
    // The links between agents of two canvases are among them: read before an agent's tool can read or make one.
    await Promise.all([loadBootSettings(), listenToAgents()]);
    installFullAutoModes();
    installElsewhereLinks();
    installAnsweredDialogs();
    installChatTitles();
    // Read once every listener above is in place, and each taken in as it comes, never after the others: no change can
    // fall between a read and its listener, nor be undone by a read taken in late.
    const [live] = await Promise.all([
      ptyList().then((ids) => (setLivePtys(ids), ids)),
      agentActivitySnapshot().then(takeActivity),
      agentUnheardSnapshot().then((unheard) => unheard?.forEach(({ nodeId, why }) => setUnheard(nodeId, why))),
      installSubagentNodes(),
    ]);
    // An agent's tools are answered from here on: with the settings read, and the agents' states known.
    await Promise.all([installMcp(), installUsage(), installCodexUsage(), installGeminiUsage(), installCodexSessions(), installShellAgents()]);
    // A `/clear` or a `/resume` in a terminal's Claude: its next Resume takes up the conversation it shows.
    installClaudeConversations();
    installMissionEvents();
    // A sub-task dummyPlane had not typed before it restarted goes once its agent's terminal runs again.
    installRedelivery();
    // A mission member's restart, whoever asks for it: a full team it takes past Max agents is told, a failed one frees its seat.
    installRestartWatch();
    // A member that exits or whose terminal is closed frees its seat: the queue starts on it at once.
    installCloseWatch();
    installMissionClock();
    installKeepAwake();
    // Turned on by the person, the Chat view is in their browser from the app's start.
    installWebAccess();
    // And the browsers that look at the whole app are told what is on the canvases.
    void installLeader().catch((error: unknown) => console.warn("browsers are not told of the canvases", error));
    // Before the alerts: a Fleet's decision is a wait (a plan's go-ahead, Land, Clean up), and one already standing is no news.
    installFleetDecisions();
    // Before the alerts: the autonomous agents' waits the Decider answers are spared the user from the first.
    installAutonomy();
    installWaitingAlerts();
    // A question of the window's own brings a hidden one back.
    installBringBack();
    // A suggestion filed (the repeat detector's, an agent's) is told in one quiet toast; each memory change is looked at for one.
    installSuggestionNews();
    installSuggestionWatch();
    installFollowWaiting();
    // The panel folds while the review, the git window, Code Studio or Notes is open (the saved panel setting is read above).
    installPanelFold();
    // An output shown large in a tab keeps its output's title, and goes with it.
    installOutputTabs();
    // The card of a chat that closes, for when the chat is opened again: what it made is still its own.
    installGoneCards();
    installFinishAlerts();
    // A board whose cards are all done, from here on: those already done say nothing.
    installBoardDoneAlerts();
    // What the user has seen is read: an agent they went back to, a board whose workspace is on screen.
    installSeenNotifications();
    // The corner widget, shown while the window is minimized, is handed what waits and what is unread from here on.
    installWidgetSync();
    // Worktrees: merged, unused ones and resting build output go by themselves (Settings › Worktrees); the first run on a project only looks.
    void installWorktreeCleanup();
    // Once the sessions alive in Rust are known: a finished agent still running after a webview reload stops too.
    installFinishedStops();
    // The finished sub-agents of the canvas on screen fold into their group's strip, and come out of it when they wait or work again.
    installFoldWatch();
    // And an agent idle past its time, with nothing running behind it, stops to free its memory; a message wakes it.
    installIdleStops();
    // A sub-agent that is a chat has its Claude ended once it reported, not three minutes later.
    installReportedEnds();
    // Someone who turned every Claude hook off is told that dummyPlane's agents have them on.
    installHooksNotice();
    // The chats of the canvas say where they stand from the start, whether their node was shown or not.
    installRoster();
    // What the chats' accounts used, for the title bar's meter and the Usage page; the engine is not started for it.
    followEngineUsage();
    // A model or a level picked in the Chat view's page comes back to the card.
    followThreadSelections();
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
    readSceneAhead();
    await projectsStore.getState().init();
    // Once the projects are read: what copies of compiled Rust dependencies cut short by the app's closing left behind (past the hour, never through a link).
    void worktreeClearLeftParts(projectsStore.getState().projects.map((project) => project.path).filter(Boolean)).catch((error: unknown) => console.warn("left copies", error));
    // Links from outside (Windows, the browser extension): a project is open now, so a thread has a canvas to open on.
    void installOutsideLinks().catch((error: unknown) => console.warn("links from outside not heard", error));
    startUpdateChecks();
    // Once the app is up and at rest: this PC gets the engine in the background, so that the first chat finds it there.
    installEnginePrefetch();
    // Code, Memory and the Settings sections: their code is fetched at rest, so that their first opening does not wait.
    fetchScreensAhead();
  })();
  return booting;
}
