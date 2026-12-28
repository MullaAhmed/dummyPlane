import { signalWire } from "@/canvas/wireActivity";
import { agentChanged, type UndoOutcome } from "@/agents/agentChanges";
import { onceAwake } from "@/agents/finishedStop";
import { removeNodes } from "@/agents/nodeRemoval";
import { sceneAccess } from "@/agents/sceneAccess";
import { missionRunsBoard, wiredBoardsOf } from "@/agents/boardLinks";
import { talk } from "@/agents/talkWires";
import { messages } from "@/i18n";
import { declaredSteps, markedSteps, MAX_STEPS } from "@/nodes/steps";
import { notify } from "@/mission/events";
import { oneLine, type Member, type Report, type ReportStatus } from "@/mission/mission";
import { adHocReported } from "@/kanban/adHocCards";
import { carriedCardReported, carriesCards } from "@/kanban/carriedCards";
import { flagMissionCard, reportedMissionCard } from "@/kanban/fleetBoards";
import { deliveryPending } from "@/mission/launch";
import { afterReport } from "@/mission/queue";
import { LEVELS } from "@/mission/router";
import { trackChildReport } from "@/mission/stalls";
import { isFleetClosed, memberOf, missionOf, missionRunner, unsentMemberOf, updateMember } from "@/mission/store";
import { EXTRA_ARGS, listExtras, missingExtras, REQUIRED_EXTRA_KINDS, spawnAgent } from "@/agents/spawn";
import { choosePreset, presetLines, type RepoPresets } from "@/agents/spawnPreset";
import { followChildReport } from "@/agents/carriedSteps";
import { titleFromNote } from "@/agents/workLine";
import { markReported, MAX_SPAWN_DEPTH, spawnedByOf } from "@/agents/spawnFamily";
import { routerLevels, WORK_KINDS } from "@/agents/spawnModel";
import { onAgentReported } from "@/nodes/terminal/minimize";
import { agentNoteOf, checkAgentNote, NOTE_CHARS, NOTE_LINES, NOTE_WORDS, takeSeed, writeAgentNote } from "@/nodes/note/agentNote";
import { isManagerRecord, nodeNameOf, nodesStore, sessionOf, terminalOf } from "@/store/nodes";
import { isRunning } from "@/store/terminalStatus";
import { splitGenerated } from "@/openui/detect";
import { editMessages } from "./editMessages";
import { agentMessages } from "./messages";
import { outReport, outStep } from "./protocol";

/** What a tool answers: MCP text content, an error the agent can read. */
export interface ToolResult {
  content: { type: "text"; text: string }[];
  isError?: boolean;
}

export const said = (text: string): ToolResult => ({ content: [{ type: "text", text }] });
export const refused = (text: string): ToolResult => ({ ...said(text), isError: true });

const t = () => messages(agentMessages);

/**
 * The tools of any Claude session, described in the interface's language. `repo`: the presets of the session's project
 * when it has some (`@/agents/spawnPreset` listedPresetsOf): spawn_agent and installed_extras then speak of them. Left out,
 * the tools are as they were before presets.
 */
export function agentTools(repo?: RepoPresets) {
  const d = t().tools;
  return [
    {
      name: "declare_steps",
      description: d.declareSteps,
      inputSchema: {
        type: "object",
        properties: { steps: { type: "array", items: { type: "string", maxLength: 40 }, minItems: 1, maxItems: MAX_STEPS } },
        required: ["steps"],
      },
    },
    {
      name: "step",
      description: d.step,
      inputSchema: {
        type: "object",
        properties: { title: { type: "string" }, state: { type: "string", enum: ["in_progress", "done", "failed"] } },
        required: ["title", "state"],
      },
    },
    {
      name: "report",
      description: d.report,
      inputSchema: {
        type: "object",
        properties: { summary: { type: "string", description: d.reportSummary }, status: { type: "string", enum: ["done", "blocked", "failed"] }, check: { type: "string", description: d.reportCheck } },
        required: ["summary", "status"],
      },
    },
    spawnAgentSpec(false, repo),
    installedExtrasSpec(repo),
  ];
}

/**
 * spawn_agent: an agent's, or a Fleet's (`fleet`), told it is for ad-hoc work beside its mission's queue. In a repo that has
 * presets (`repo`) its description lists them, one line each, and `preset` is an argument: the lists are then required of
 * a call that gives no preset only, which the handler checks (`spawnAgentTool`), so the schema asks for the task alone.
 */
export function spawnAgentSpec(fleet = false, repo?: RepoPresets) {
  const d = t().tools;
  const presets = repo !== undefined && repo.presets.length > 0;
  const listed = presets ? " " + d.spawnPresets(presetLines(repo), repo.subagentDefault?.name, !fleet) : "";
  return {
    name: "spawn_agent",
    description: (fleet ? d.fleetSpawnAgent : d.spawnAgent)(MAX_SPAWN_DEPTH, presets) + listed,
    inputSchema: {
      type: "object",
      properties: {
        task: { type: "string", description: d.spawnTask },
        title: { type: "string", maxLength: 60, description: d.spawnTitle },
        model: { type: "string", description: d.spawnModel },
        level: { type: "string", enum: Object.values(LEVELS).map((l) => l.label), description: d.spawnLevel(routerLevels()) },
        skills: { type: "array", items: { type: "string" }, description: presets ? d.spawnSkillsPresets : d.spawnSkills },
        mcp_servers: { type: "array", items: { type: "string" }, description: presets ? d.spawnMcpServersPresets : d.spawnMcpServers },
        plugins: { type: "array", items: { type: "string" }, description: presets ? d.spawnPluginsPresets : d.spawnPlugins },
        ...(presets ? { preset: { type: "string", description: d.spawnPreset(!fleet) } } : {}),
        // An agent's only: a Fleet splits its work through its mission, and its sub-agent does the work. kind too: a
        // Fleet's ad-hoc sub-agents are lookups and checks, held to low or medium while its mission runs.
        ...(fleet
          ? {}
          : {
              role: { type: "string", enum: ["manager"], description: d.spawnRole },
              step: { type: "string", maxLength: 40, description: d.spawnStep },
              kind: { type: "string", enum: [...WORK_KINDS], description: d.spawnKind },
            }),
        card: { type: "string", description: messages(editMessages).carry.arg },
      },
      // Every kind of a pick, the spawner's choice for this task (`[]` for none): none is left to the CLI's defaults. Where
      // presets exist a preset gives the kit instead, and the handler asks for the lists of a call that names none.
      required: ["task", ...(presets ? [] : REQUIRED_EXTRA_KINDS.map((kind) => EXTRA_ARGS[kind]))],
    },
  };
}

/** installed_extras: what spawn_agent's skills, mcp_servers and plugins can name, for the CLI a sub-agent of the caller runs. */
export function installedExtrasSpec(repo?: RepoPresets) {
  const d = t().tools;
  return { name: "installed_extras", description: repo && repo.presets.length > 0 ? d.installedExtrasPresets : d.installedExtras, inputSchema: { type: "object", properties: {}, required: [] as string[] } };
}

/**
 * Internal names of the agents' tools (`./protocol.ts`), link_agent (`./linkTools.ts`) and outputs' (`./nodeTools.ts`) included;
 * spawn_agent is a Fleet's too, and so are linked_agents, message_agent and read_agent, for the agents wired to it (`FLEET_LINK_TOOLS`).
 */
export const AGENT_ONLY = new Set(["declarer_etapes", "etape", "rendre_compte", "quick_note", "link_agent", "hand_off", "show_output", "make_worktree", "warm_worktree", "open_conversation"]);

/**
 * Whether the agent `nodeId` keeps a quick note of its own (quick_note): a top agent, the user's. A sub-agent (spawn_agent)
 * and a mission's agent (its Fleet's, started by its Manager) do not: their task is their parent's to show. Its unsent
 * agents too: a session lists its tools before dummyPlane types its sub-task.
 */
export const keepsQuickNote = (nodeId: string) => !spawnedByOf(nodeId) && !memberOf(nodeId, { evenUnsent: true });

/** Whether `./router` lists quick_note to the node: an agent's terminal, neither a Manager nor a Decider, that keeps a note. */
export function offersQuickNote(nodeId: string): boolean {
  const record = nodesStore.getState().nodes[nodeId];
  return record?.kind === "terminal" && !isManagerRecord(record) && !terminalOf(record)?.decider && keepsQuickNote(nodeId);
}

/** quick_note: listed to a top agent only (`keepsQuickNote`). */
export function quickNoteSpec() {
  const d = t().tools;
  return {
    name: "quick_note",
    description: d.quickNote(NOTE_WORDS, NOTE_LINES),
    inputSchema: { type: "object", properties: { text: { type: "string", maxLength: NOTE_CHARS, description: d.quickNoteText } }, required: ["text"] },
  };
}

/**
 * A top agent writes what it is on in its own quick note, beside its terminal (`@/nodes/note/agentNote`): short sentences
 * only, which the check enforces. A sub-agent that calls it anyway is told so, with nothing written and no error.
 */
export async function quickNoteTool(nodeId: string, args: Record<string, unknown>): Promise<ToolResult> {
  const n = t().note;
  if (!keepsQuickNote(nodeId)) return said(n.notTop);
  const check = checkAgentNote(args.text);
  if ("error" in check) {
    if (check.error === "words") return refused(n.words(NOTE_WORDS, check.sentences));
    return refused(check.error === "lines" ? n.lines(NOTE_LINES) : check.error === "chars" ? n.chars(NOTE_CHARS) : n.empty);
  }
  // What the note said before, to put back (an Undo that never undoes a later change).
  const found = noteOfAgent(nodeId);
  // The note dummyPlane seeded from the user's first prompt becomes the agent's own: told, and undone, as new.
  const seeded = takeSeed(nodeId, found?.before);
  const written = await writeAgentNote(nodeId, check.text);
  if (!written) return refused(n.noCanvas);
  titleFromNote(nodeId, check.text);
  const created = written === "created" || seeded;
  told(nodeId, created, check.text, found?.before);
  return said(created ? n.created : n.updated);
}

/** The agent's own quick note now (its node id), and the text it holds. */
function noteOfAgent(nodeId: string): { before: string } | null {
  const record = nodesStore.getState().nodes[nodeId];
  const scene = record ? sceneAccess(record.workspaceId) : null;
  const id = scene ? agentNoteOf(scene.elements(), nodeId) : null;
  const note = id ? nodesStore.getState().nodes[id] : undefined;
  return note?.kind === "note" ? { before: note.payload.text } : null;
}

/**
 * The user is told of the quick note, once, with an Undo: a note made is taken away, a note rewritten goes back to what
 * it said, each only while it still reads what the agent wrote.
 */
function told(nodeId: string, created: boolean, wrote: string, before: string | undefined) {
  const record = nodesStore.getState().nodes[nodeId];
  const scene = record ? sceneAccess(record.workspaceId) : null;
  const noteId = scene ? agentNoteOf(scene.elements(), nodeId) : null;
  if (!record || !noteId) return;
  const u = messages(editMessages).undo;
  const actor = nodeNameOf(record) || messages(editMessages).someone;
  agentChanged({
    agentId: nodeId,
    workspaceId: record.workspaceId,
    nodeId: noteId,
    text: messages(editMessages).change.quickNote(actor, created),
    undo: (): UndoOutcome => {
      const now = nodesStore.getState().nodes[noteId];
      if (now?.kind !== "note") return { done: false, why: u.quickNoteGone };
      if (now.payload.text !== wrote) return { done: false, why: u.quickNoteChangedSince };
      if (!created && before !== undefined) {
        nodesStore.getState().update(noteId, { text: before });
        return { done: true };
      }
      return removeNodes(record.workspaceId, [noteId]) ? { done: true } : { done: false, why: u.quickNoteGone };
    },
  });
}

/** Who hears an agent's news over a wire: whoever runs its mission (its Manager, or its Fleet run the old way), else the agent that spawned it. */
const listenerOf = (nodeId: string) => {
  const found = memberOf(nodeId);
  return found ? missionRunner(found.fleetId) : spawnedByOf(nodeId);
};

export function declareSteps(nodeId: string, args: Record<string, unknown>): ToolResult {
  const steps = declaredSteps(args.etapes);
  if (typeof steps === "string") return refused(steps);
  nodesStore.getState().update(nodeId, { steps });
  signalWire(nodeId, "toFleet", listenerOf(nodeId));
  return said(t().agent.declared(steps.length));
}

export function markStep(nodeId: string, args: Record<string, unknown>): ToolResult {
  const current = terminalOf(nodesStore.getState().nodes[nodeId])?.steps ?? [];
  const steps = markedSteps(current, args.titre, args.etat);
  if (typeof steps === "string") return refused(steps);
  nodesStore.getState().update(nodeId, { steps });
  // Its fleet's wire (or its parent's) shows the news coming up, whether or not a mission runs.
  signalWire(nodeId, "toFleet", listenerOf(nodeId));
  const step = steps.find((s) => s.title.toLowerCase() === String(args.titre).trim().toLowerCase())!;
  const state = outStep(step.state);
  return said(t().agent.marked(step.title, state));
}

/** installed_extras: the skills, MCP servers and plugins a sub-agent of the caller could be given (`@/agents/spawn`). */
export async function installedExtrasTool(nodeId: string): Promise<ToolResult> {
  const result = await listExtras(nodeId);
  return result.error ? refused(result.text) : said(result.text);
}

/**
 * spawn_agent: a sub-agent opens as a terminal beside the caller (`@/agents/spawn`). The preset comes first
 * (`choosePreset`, the table of the design): a preset of the repo stands in for the lists, and so does the repo's
 * Sub-agent default for a call that gives neither. Without one, the call must pick every kind (`REQUIRED_EXTRA_KINDS`)
 * even though the schema says so: a session keeps the tool list it read at its start, and a model may ignore it. Refused
 * first, naming what is missing or what to do instead: nothing is read or opened.
 */
export async function spawnAgentTool(nodeId: string, args: Record<string, unknown>): Promise<ToolResult> {
  const chosen = await choosePreset(nodeId, args);
  if (chosen.refusal) return refused(chosen.refusal);
  if (!chosen.preset) {
    const missing = missingExtras(args);
    if (missing) return refused(missing);
  }
  const result = await spawnAgent(nodeId, args, chosen);
  return result.error ? refused(result.text) : said(result.text);
}

/**
 * What a manager hears besides a sub-agent's report when a Kanban board is wired to it (one a mission does not run:
 * its Manager's cards follow the reports by themselves): the card is its to move, and where. Nothing for a parent
 * with no board, or whose scene was never read.
 */
function boardNote(parentId: string, status: ReportStatus): string {
  const boards = wiredBoardsOf(parentId);
  if (!boards?.some(({ nodeId }) => !missionRunsBoard(nodeId))) return "";
  return ` — ${t().agent.boardNote(outReport(status))}`;
}

/**
 * A spawned agent's report, typed into the agent or the Fleet that spawned it
 * as a mission report is into its fleet: queued while that one is busy. Null
 * when nobody spawned it.
 */
function reportToParent(nodeId: string, summary: string, status: ReportStatus, cardNote = ""): ToolResult | null {
  const parentId = spawnedByOf(nodeId);
  if (!parentId) return null;
  const nodes = nodesStore.getState().nodes;
  const name = nodeNameOf(nodes[nodeId]) || "A sub-agent";
  // Its task is done: it no longer counts against the sub-agents at work.
  markReported(nodeId);
  // The step of its parent's frieze it carried follows its report.
  followChildReport(nodeId, status);
  talk(nodeId, parentId);
  if (!sessionOf(nodes[parentId])) return said(t().agent.unheardParent);
  // Typed, it is watched: a parent that compacted while idle may never take it up (`@/mission/stalls`).
  // A card it carried moved by itself: the line says where, not that it is the parent's to move.
  const note = cardNote ? ` — ${cardNote}` : boardNote(parentId, status);
  const line = `${t().agent.reported(name, outReport(status), oneLine(summary))}${note}`;
  // A parent asleep (`@/agents/idleStop`) wakes on its own conversation to hear it; one stopped by the user does not.
  const told = onceAwake(parentId, () => notify(parentId, line, () => trackChildReport(parentId, name, outReport(status), oneLine(summary))));
  if (!told) return said(t().agent.unheardParent);
  return said(t().agent.sentToParent(nodeNameOf(nodes[parentId]) || "your parent agent"));
}

/**
 * A member's report as the mission's record, its Kanban card following: "Reported, not merged" on "done" (Done is the
 * merge's), on alert on "blocked" or "failed" (in "Blocked" on a board a Manager runs). The agent's own `report`, and a
 * Manager recording the work of an agent that finished without reporting (`merge` with agent) both come here: the same
 * seat freed, the same card, the same queue (`afterReport`, the caller's).
 */
export function recordMemberReport(fleetId: string, member: Pick<Member, "nodeId" | "task">, report: Report, patch: Partial<Member> = {}) {
  updateMember(fleetId, member.nodeId, { report, ...patch });
  const mission = missionOf(nodesStore.getState().nodes[fleetId]);
  // An agent that left its task (abandoned: next_task, requeue_task, drop_task) moves no card: the task is another's now, or nobody's.
  if (mission?.members.some((m) => m.nodeId === member.nodeId && !m.handedTo && m.abandoned)) return;
  const plan = mission?.plan;
  if (report.status === "termine") void reportedMissionCard(fleetId, plan, member.task).catch(() => undefined);
  else void flagMissionCard(fleetId, plan, member.task, report.status === "bloque" ? "blocked" : "failed").catch(() => undefined);
}

/**
 * `report`: inside a mission its fleet hears it; an agent
 * opened with spawn_agent reports to its parent too; otherwise nobody listens.
 * `ui`: the summary as the agent wrote it in OpenUI Lang, when it did
 * (`reportTool`); `resume` is then its text.
 */
export function report(nodeId: string, args: Record<string, unknown>, ui?: string): ToolResult {
  onAgentReported(nodeId, args.statut, args.resume, ui);
  // A sub-task dummyPlane gave up typing and another hand gave (its Manager's `write`, the user's paste, a
  // `message_agent`) is the agent's all the same: its report is the mission's, or `merge` finds nobody done, its seat
  // stays held and the queue stalls (12 Nov, wt-be-upload-land: 4 agents, the report "passed on" to a Manager that
  // never recorded it). Not while dummyPlane still means to type it: a word of the agent's last sub-task, then.
  const sent = memberOf(nodeId, { evenClosed: true });
  const unsent = sent || deliveryPending(nodeId) ? null : unsentMemberOf(nodeId);
  const found = sent ?? unsent;
  // Its own task handed on (`hand_off` own): another lane holds it, and a report here would merge it and move its card.
  if (found?.member.handedOff && found.member.abandoned && !found.member.report) return said(t().agent.handedOffReport);
  const spawned = spawnedByOf(nodeId) !== undefined;
  // An agent nobody opened reports to no one, but a card handed to it (message_agent's `card`) follows its report.
  if (!found && !spawned && !carriesCards(nodeId)) return said(t().agent.noMission);
  const text = typeof args.resume === "string" ? args.resume.trim() : "";
  const status = args.statut;
  if (!text) return refused(t().agent.summarize);
  // Whoever gave the work hears what the agent went without, whether or not it says so itself.
  const { wentWithout: without, withoutFault } = sessionOf(nodesStore.getState().nodes[nodeId]) ?? {};
  const summary = without ? `${text} (${t().agent.wentWithout(without, withoutFault)})` : text;
  if (status !== "termine" && status !== "bloque" && status !== "echec") return refused(t().agent.unknownStatus(String(status)));
  // An agent its Fleet opened beside the plan has a card on the mission's board: it follows (none for any other agent).
  void adHocReported(nodeId, status).catch(() => undefined);
  // The cards it carries (`card` of spawn_agent or message_agent) follow: Done, or Blocked, the summary in their notes.
  const cards = carriedCardReported(nodeId, status, summary);
  const answered = (text: string) => said([text, cards.answer].filter(Boolean).join(" "));
  // A team agent under its Manager reports once, to its mission: its parent is the one that runs it.
  const runner = found ? missionRunner(found.fleetId) : undefined;
  const toParent = runner !== undefined && spawnedByOf(nodeId) === runner ? null : reportToParent(nodeId, summary, status, cards.line);
  if (!found) return answered(toParent?.content[0].text ?? messages(editMessages).carry.kept);
  // `merge` merges every "done" branch again: a merged one stays so until then (final review H2).
  const check = typeof args.check === "string" ? oneLine(args.check) : "";
  // Its text is dropped with its delivery: a restart of its terminal would type it on top of what it did since.
  const at = Date.now();
  recordMemberReport(found.fleetId, found.member, { summary, status, at, ...(check ? { check } : {}) }, unsent ? { sentAt: at, brief: undefined } : {});
  const listener = runner ?? found.fleetId;
  talk(nodeId, listener);
  // Queued even when nobody listens: a relaunched or restored Manager or fleet hears it then (final review R3).
  // Under a Manager, the Fleet never hears it: the team's news is the Manager's.
  notify(listener, t().agent.reported(found.member.name, outReport(status), oneLine(summary)));
  // The queue moves on without it: a stopped fleet must not stall the night.
  void afterReport(found.fleetId, nodeId);
  const heard = !isFleetClosed(found.fleetId) && isRunning(listener);
  const toFleet = !heard ? t().agent.unheard : listener === found.fleetId ? t().agent.sent : t().agent.sentToParent(nodeNameOf(nodesStore.getState().nodes[listener]) || "the Manager");
  return answered(toParent ? `${toFleet} ${toParent.content[0].text}` : toFleet);
}

/**
 * `report` as an agent calls it: a summary written in OpenUI Lang is kept to
 * be drawn (the edit panel), and passed on as text everywhere a line or plain
 * words go (the fleet's and the parent's terminals, the fleet's tools, a card).
 */
export async function reportTool(nodeId: string, args: Record<string, unknown>): Promise<ToolResult> {
  if (typeof args.resume !== "string") return report(nodeId, args);
  const { text, ui, errors } = await splitGenerated(args.resume.trim());
  // Before anything is recorded: the agent fixes it and reports again.
  if (errors) return refused(t().output.summaryInvalid(errors));
  return report(nodeId, { ...args, resume: text }, ui);
}
