import { parseLink } from "@/links/t3Link";
import { linkedAgentsOf } from "@/agents/agentLinks";
import { AGENTS } from "@/agents/catalog";
import { fromStoredKind } from "@/canvas/nodeElement";
import { formatClock } from "@/i18n/format";
import { messages } from "@/i18n";
import { sameName, type Member } from "@/mission/mission";
import { managerNameOf } from "@/mission/manager";
import { agentState, linkedTeamAgents, missionOf } from "@/mission/store";
import { showOutput } from "@/nodes/output/show";
import { OUTPUT_HEIGHT, OUTPUT_WIDTH } from "@/nodes/output/size";
import { entryOfElement, subagentNodesStore } from "@/nodes/subagent/store";
import { subagentAbout, subagentAnswer, subagentType } from "@/nodes/subagent/title";
import { agentScreen, onScreen } from "@/engine/together/screen";
import { COMPONENT_NAMES } from "@/openui/detect";
import { nodeNameOf, nodesStore, sessionOf, terminalOf } from "@/store/nodes";
import { workspacesStore } from "@/store/workspaces";
import { closedHolding } from "@/store/closedCanvases";
import { editMessages } from "./editMessages";
import { refused, said, type ToolResult } from "./agentTools";
import { agentMessages } from "./messages";
import { readGroupNode, readNoteNode } from "./nodeEdits";
import { outAgentState, outReport } from "./protocol";

/**
 * The tools about dummyPlane's nodes themselves: an agent or a Fleet shows its output
 * (show_output, output_guide), and any agent reads a node from the link the
 * user pasted to it (read_node), with no wire between them: the user handing
 * the link over is the consent.
 */

const t = () => messages(agentMessages);

/** Their specs: show_output and output_guide for agents and a Fleet, read_node for everyone. */
export function outputTools() {
  const d = t().tools;
  return [
    {
      name: "show_output",
      description: d.showOutput(COMPONENT_NAMES.join(", ")),
      inputSchema: {
        type: "object",
        properties: {
          title: { type: "string", maxLength: 80, description: d.showTitle },
          ui: { type: "string", description: d.showUi },
          output: { type: "string", description: d.showOutputId },
          new: { type: "boolean", description: d.showNew },
          width: { type: "integer", minimum: OUTPUT_WIDTH.min, maximum: OUTPUT_WIDTH.max, description: d.showWidth },
          height: { type: "integer", minimum: 0, maximum: OUTPUT_HEIGHT.max, description: d.showHeight(OUTPUT_HEIGHT.min) },
        },
        required: ["title", "ui"],
      },
    },
    outputGuideSpec(),
  ];
}

export function outputGuideSpec() {
  return { name: "output_guide", description: t().tools.outputGuide, inputSchema: { type: "object", properties: {} } };
}

export function readNodeSpec() {
  const d = t().tools;
  return {
    name: "read_node",
    description: d.readNode,
    inputSchema: {
      type: "object",
      properties: {
        link: { type: "string", description: d.readLink },
        lines: { type: "integer", minimum: 1, maximum: 400, description: d.readNodeLines },
      },
      required: ["link"],
    },
  };
}

export async function showOutputTool(nodeId: string, args: Record<string, unknown>): Promise<ToolResult> {
  const result = await showOutput(nodeId, args);
  return result.error ? refused(result.text) : said(result.text);
}

/** OpenUI loads here, on the first call: listing the tools never loads it. */
export async function outputGuideTool(): Promise<ToolResult> {
  const { kitGuide } = await import("@/openui/kit/guide");
  return said(kitGuide());
}

/**
 * A node's link (`dummyplane://<stored kind>/<id>`), or its bare id; null when it is neither. A chat's T3 link (what its
 * "Copy link" gives, `@/links/t3Link`) names its card: none (an empty id) when no card shows that thread.
 */
export function parseNodeLink(raw: string): { kind: string | null; id: string } | null {
  const text = raw.trim().replace(/^<|>$/g, "");
  const link = /^dummyplane:\/\/([a-z]+)\/([\w-]+)\/?$/i.exec(text);
  if (link) return { kind: link[1].toLowerCase(), id: link[2] };
  const thread = parseLink(text);
  if (thread) {
    const { nodes, isClosed } = nodesStore.getState();
    const card = Object.entries(nodes).find(([id, record]) => !isClosed(id) && terminalOf(record)?.engine?.threadId === thread.threadId)?.[0];
    return { kind: "terminal", id: card ?? closedHolding(workspacesStore.getState().closed, (agent) => agent.threadId === thread.threadId)?.agent.id ?? "" };
  }
  return /^[\w-]+$/.test(text) ? { kind: null, id: text } : null;
}

function readTerminal(nodeId: string, lines: number): ToolResult | Promise<ToolResult> {
  const r = t().read;
  const record = nodesStore.getState().nodes[nodeId];
  const session = sessionOf(record);
  const name = nodeNameOf(record) || (session ? AGENTS[session.agent].label : nodeId);
  const head = [r.terminal(name, session ? AGENTS[session.agent].label : "terminal", outAgentState(agentState(nodeId)))];
  const payload = terminalOf(record);
  if (payload?.task) head.push(r.task(payload.task));
  if (payload?.lastReport) head.push(r.report(payload.lastReport.status, payload.lastReport.summary));
  return onScreen(agentScreen(nodeId, lines, t().chat.unread), (screen) => said([...head, screen ? `${r.screen(lines)}\n${screen}` : r.notShown].join("\n")));
}

/** dummyPlane keeps a subagent's prompt and texts up to a length (src-tauri subagent_transcript.rs), marked with "…". */
const cut = (text: string) => text.endsWith("…");

function readSubagent(elementId: string, link: string): ToolResult | null {
  const r = t().read;
  const entry = entryOfElement(subagentNodesStore.getState().agents, elementId);
  if (!entry) return null;
  const parent = nodeNameOf(nodesStore.getState().nodes[entry.nodeId]) || "a terminal";
  const out = [r.subagent(subagentType(entry), entry.state, parent)];
  const about = subagentAbout(entry);
  if (about) out.push(r.asked(about));
  const prompt = entry.lines.find((line) => line.kind === "prompt")?.text ?? entry.prompt;
  if (prompt) out.push(`${r.prompt}\n${prompt}${cut(prompt) ? `\n${r.cut(2000)}` : ""}`);
  const answer = subagentAnswer(entry);
  if (answer) out.push(`${r.result}\n${answer.text}${cut(answer.text) ? `\n${r.cut(4000)}` : ""}`);
  else out.push(entry.state === "done" ? r.noResult : r.running);
  const rest = entry.lines.filter((line) => line.kind !== "prompt").slice(-60);
  if (rest.length) out.push(`${r.transcript}\n${rest.map((line) => `[${line.kind}] ${line.text}`).join("\n")}`);
  return said(`${out.join("\n\n")}\n\n(${link})`);
}

/** What the caller named: its terminal, and what its mission kept of it when the terminal is gone. */
interface Called {
  nodeId: string;
  fleetId: string;
  member?: Member;
}

/**
 * The agent the caller names the way its own `mission` and `team` print it: by name, by id, or by the first characters
 * of an id. For a Fleet, a Manager or a mission's agent: the mission's members (closed ones too), its Manager, and the
 * agents the Fleet is wired to. Only the missions the caller runs or works for: reading by name is no way round the
 * link the user hands over.
 */
function agentCalled(callerId: string, wanted: string): Called | null {
  const prefix = /^[0-9a-f-]{4,}$/i.test(wanted) ? wanted.toLowerCase() : null;
  const nodes = nodesStore.getState().nodes;
  const found: Called[] = [];
  const consider = (called: Called, name: string) => {
    if (called.nodeId === wanted || sameName(name, wanted) || (prefix !== null && called.nodeId.startsWith(prefix))) found.push(called);
  };
  for (const [fleetId, record] of Object.entries(nodes)) {
    const mission = missionOf(record);
    if (!mission || !(fleetId === callerId || mission.manager === callerId || mission.members.some((m) => m.nodeId === callerId))) continue;
    for (const member of mission.members) consider({ nodeId: member.nodeId, fleetId, member }, member.name);
    // `mission` names its Manager by its name; "Manager" is what an unnamed one is called.
    if (mission.manager) consider({ nodeId: mission.manager, fleetId }, managerNameOf(fleetId));
    // The agents wired to the Fleet, which `mission` lists as linked before they join its team.
    for (const agent of linkedTeamAgents(fleetId)) consider({ nodeId: agent.nodeId, fleetId }, agent.name);
  }
  // An id says which one; a name shared by an agent and its replacement says the live one, else the latest.
  const last = (list: Called[]) => list[list.length - 1];
  return found.find((f) => f.nodeId === wanted) ?? last(found.filter((f) => nodes[f.nodeId])) ?? last(found) ?? null;
}

/** A member its mission still lists whose terminal is gone: what the mission kept of it, said as stopped, not as unknown. */
function readGoneMember({ fleetId, member }: Called & { member: Member }, link: string): ToolResult {
  const r = t().read;
  const out = [r.memberGone(member.name, nodeNameOf(nodesStore.getState().nodes[fleetId]) || "its Fleet"), r.task(member.task)];
  if (member.report) out.push(r.report(outReport(member.report.status), member.report.summary));
  out.push(r.branch(member.branch));
  return said(`${out.join("\n")}\n\n(${link})`);
}

/** read_node: what the node behind a dummyPlane link shows; `callerId` is the agent asking, for the names a mission lists. */
export async function readNodeTool(args: Record<string, unknown>, callerId = ""): Promise<ToolResult> {
  const r = t().read;
  const raw = typeof args.link === "string" ? args.link : "";
  if (!raw.trim()) return refused(r.what);
  const parsed = parseNodeLink(raw);
  if (!parsed) return refused(r.notALink(raw.trim()));
  const lines = typeof args.lines === "number" ? Math.min(400, Math.max(1, Math.floor(args.lines))) : 80;
  const link = raw.trim();
  if (parsed.kind === "subagent") return readSubagent(parsed.id, link) ?? refused(r.subagentGone(link));
  // A group has no stored kind and no node record: only the id list_nodes gives, read on the caller's own canvas.
  if (parsed.kind === "group") return readGroupNode(callerId, parsed.id) ?? refused(r.notFound(link));
  if (parsed.kind !== null && fromStoredKind(parsed.kind) === null) return refused(r.notALink(link));
  const record = nodesStore.getState().nodes[parsed.id];
  if (!record) {
    const sub = parsed.kind === null ? readSubagent(parsed.id, link) : null;
    if (sub) return sub;
    // A fleet reads its team by the names `mission` and `team` print: a name, a short id, or the id of a terminal since closed.
    if (parsed.kind === null || parsed.kind === "terminal") {
      const called = agentCalled(callerId, parsed.id);
      if (called) {
        if (nodesStore.getState().nodes[called.nodeId]) return readTerminal(called.nodeId, lines);
        if (called.member) return readGoneMember({ ...called, member: called.member }, link);
      }
      const linked = linkedAgentsOf(callerId)?.find((a) => sameName(a.name, parsed.id));
      if (linked) return readTerminal(linked.nodeId, lines);
    }
    if (parsed.kind === null) {
      const group = readGroupNode(callerId, parsed.id);
      if (group) return group;
    }
    const shut = workspacesStore.getState().closed.find((canvas) => parsed.id in canvas.nodes);
    if (shut) return refused(r.onClosed(shut.nodes[parsed.id] || link, shut.name));
    return refused(r.notFound(link));
  }
  switch (record.kind) {
    case "terminal":
    case "fleet":
      return readTerminal(parsed.id, lines);
    case "output": {
      const { title, source, ui, updatedAt } = record.payload;
      const from = nodeNameOf(nodesStore.getState().nodes[source]) || "an agent";
      const { generatedAsText } = await import("@/openui/plainText");
      return said(`${r.output(title, from, updatedAt ? formatClock(updatedAt, Date.now()) : "")}\n\n${generatedAsText(ui)}`);
    }
    case "note":
      return readNoteNode(parsed.id, record.payload.text, record.workspaceId);
    case "file":
      return said(r.file(record.payload.path));
    case "browser":
      return said(messages(editMessages).nodes.read.browser(nodeNameOf(nodesStore.getState().nodes[record.payload.chatId])));
    case "kanban": {
      const { columns, cards } = record.payload;
      const board = columns.map((c) => `## ${c.title}\n${c.cardIds.map((id) => `- ${cards[id]?.title ?? id}${cards[id]?.notes ? `: ${cards[id].notes}` : ""}`).join("\n")}`);
      return said(`${r.board}\n\n${board.join("\n\n")}`);
    }
    default:
      return refused(r.other(String((record as { kind: string }).kind)));
  }
}
