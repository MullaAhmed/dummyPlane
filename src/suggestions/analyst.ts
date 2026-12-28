import { findLoadedPreset } from "@/agentPresets/store";
import { sendChatLine } from "@/engine/chatSession";
import { accountsKnown, asChat, launchesChat, launchModel } from "@/engine/launchChat";
import { toast } from "sonner";
import { projectOfWorkspace, withDefaultPreset } from "@/agentPresets/launch";
import { showCanvas } from "@/agentPresets/launchPreset";
import { agentsStore } from "@/agents/agentsStore";
import { IN_VIEW } from "@/agents/arrivals";
import { AGENTS } from "@/agents/catalog";
import { resolveDefaultAgent } from "@/agents/defaultAgent";
import { holdFor } from "@/agents/dialogs";
import { watchFirstQuestion } from "@/agents/firstQuestion";
import { nameForNewAgent } from "@/agents/naming";
import { personMayStart } from "@/agents/personStart";
import { viewportCenter } from "@/agents/placement";
import { addTerminal, placeTerminal } from "@/agents/terminals";
import { modelRouterStore } from "@/app/modelRouterSetting";
import { claudeListed } from "@/modelProxy/models";
import { arrive } from "@/canvas/arrive";
import { canvasStore } from "@/canvas/canvasStore";
import { confirmAction } from "@/components/confirm";
import { messages } from "@/i18n";
import { ptyWrite, type AgentId } from "@/ipc/pty";
import { ptySendLine } from "@/agents/appLine";
import { toastError } from "@/lib/errorToast";
import { suggestMessages } from "@/mcp/suggestMessages";
import { whenReady } from "@/mission/ready";
import { routeLevel } from "@/mission/router";
import { newTerminalPayload } from "@/nodes/terminal/launch";
import { freshText, quietFor } from "@/nodes/terminal/registry";
import { currentWorkArea } from "@/shell/lane";
import { nodesStore, nodeNameOf, sessionOf } from "@/store/nodes";
import { screenTabId } from "@/store/screen";
import { projectsStore } from "@/store/projects";
import { isRunning } from "@/store/terminalStatus";
import { workspaceFolder } from "@/store/workspaceFolder";
import { suggestionsMessages } from "./messages";

/**
 * Improve the harness (docs/design/suggestions.md): one analyst agent, opened by the user's click after a confirm that
 * says what it reads, on the project's canvas, on the user's default agent and preset at level high. Its brief lists the
 * sessions dummyPlane knows for the project and where each agent keeps its conversations; it reads them read-only, with
 * the memory, the presets, the fleet types and the skills, and files what it finds through `suggest`.
 */

export interface KnownSession {
  cli: string;
  name: string;
  sessionId: string;
  agent: AgentId;
}

/** The sessions of the project's terminals, as dummyPlane's nodes know them: each CLI's session id. */
export function knownSessions(projectId: string): KnownSession[] {
  const nodes = nodesStore.getState().nodes;
  const sessions: KnownSession[] = [];
  const seen = new Set<string>();
  for (const record of Object.values(nodes)) {
    if (projectOfWorkspace(record.workspaceId) !== projectId) continue;
    const session = sessionOf(record);
    if (!session?.sessionId || seen.has(session.sessionId)) continue;
    seen.add(session.sessionId);
    sessions.push({ cli: AGENTS[session.agent]?.label ?? session.agent, name: nodeNameOf(record) || "", sessionId: session.sessionId, agent: session.agent });
  }
  return sessions;
}

/** A folder as Claude names its conversations' folder: every character but letters and digits a hyphen. */
export const transcriptSlug = (folder: string): string => folder.replace(/[^A-Za-z0-9]/g, "-");

/** Where each agent keeps its conversations, for the brief: the project's own CLIs', Claude's and Codex's always. */
export function conversationPlaces(folder: string, sessions: readonly KnownSession[]): string[] {
  const a = messages(suggestMessages).analyst;
  const places = [a.claudePlace(`~/.claude/projects/${transcriptSlug(folder)}/`), a.codexPlace];
  const others = [...new Set(sessions.filter((s) => s.agent !== "claude" && s.agent !== "codex").map((s) => s.cli))];
  return [...places, ...others.map((cli) => a.otherPlace(cli))];
}

/** The analyst's brief, from what dummyPlane knows of the project. */
export function analystBrief(project: { name: string; path: string }, sessions: readonly KnownSession[]): string {
  return messages(suggestMessages).analyst.brief({
    project: project.name,
    folder: project.path,
    sessions: sessions.map(({ cli, name, sessionId }) => ({ cli, name, sessionId })),
    places: conversationPlaces(project.path, sessions),
  });
}

/** Types the brief once the agent's prompt is up; a toast when it never comes. */
async function deliverBrief(nodeId: string, agent: AgentId, text: string) {
  const t = messages(suggestionsMessages).harness;
  try {
    const ready = await whenReady({
      running: () => isRunning(nodeId),
      quietMs: () => quietFor(nodeId),
      screen: () => freshText(nodeId, 50),
      press: (keys) => ptyWrite(nodeId, keys),
      agent,
      waitLonger: () => isRunning(nodeId),
      held: holdFor(nodeId),
    });
    if (!ready || !isRunning(nodeId)) {
      toastError(t.notReady, { next: t.notReadyNext });
      return;
    }
    await ptySendLine(nodeId, text);
  } catch (error) {
    toastError(t.notReady, { error, next: t.notReadyNext });
  }
}

/** The button's and the palette's: asks first, then opens the analyst. */
export async function startHarnessReview(projectId: string): Promise<void> {
  const t = messages(suggestionsMessages).harness;
  const sessions = knownSessions(projectId);
  const yes = await confirmAction({ title: t.title, description: t.description(sessions.length), confirm: t.start, cancel: t.cancel });
  if (!yes) return;
  const project = projectsStore.getState().projects.find((p) => p.id === projectId);
  if (!project || !(await showCanvas())) {
    toastError(t.noCanvas);
    return;
  }
  const workspaceId = screenTabId();
  if (!workspaceId || projectOfWorkspace(workspaceId) !== projectId) {
    toastError(t.noCanvas);
    return;
  }
  try {
    const agent = resolveDefaultAgent(agentsStore.getState().agents);
    if (!(await personMayStart(workspaceId, [agent]))) return;
    const name = await nameForNewAgent(workspaceId);
    const options = { agent, cwd: workspaceFolder(workspaceId), shell: agentsStore.getState().shells[0] ?? "default", title: t.agentTitle, command: "" };
    const terminal = await withDefaultPreset(newTerminalPayload(options, name), projectId);
    // Level high, on the agent it opens on: a preset that names a model keeps its own (it wins at launch).
    const model = routeLevel(agent, "eleve", modelRouterStore.getState().levels, { fixed: true, listed: claudeListed }).model;
    if (model && !terminal.presetId) terminal.model = model;
    // On Claude it is a chat, as every agent the person starts (`@/engine/launchChat`): the routed model is its model.
    if (agent === "claude") await accountsKnown();
    const chat = launchesChat(agent, terminal);
    const preset = terminal.presetId ? findLoadedPreset(terminal.presetId) : undefined;
    const payload = chat ? asChat(terminal, preset?.model || terminal.model || (await launchModel(terminal.cwd)), preset) : terminal;
    const center = viewportCenter(canvasStore.getState().view, currentWorkArea());
    const nodeId = await addTerminal(workspaceId, payload, center, null, IN_VIEW, (elements, element) => placeTerminal(elements, element, null, [], center));
    if (!nodeId) {
      toastError(t.failed);
      return;
    }
    if (!chat) watchFirstQuestion(nodeId, agent);
    arrive(nodeId);
    toast.success(t.started(name));
    const brief = analystBrief(project, sessions);
    void (chat ? sendChatLine(nodeId, brief).catch((error: unknown) => toastError(t.notReady, { error, next: t.notReadyNext })) : deliverBrief(nodeId, agent, brief));
  } catch (error) {
    toastError(t.failed, { error });
  }
}
