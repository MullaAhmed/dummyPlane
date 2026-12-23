import { logInfo } from "@/app/log";
import { agentChanged } from "@/agents/agentChanges";
import { changeDid } from "@/agents/changeLine";
import { pulseWire } from "@/agents/talkWires";
import { autonomousOf } from "@/autonomy/decider";
import type { ScreenDialog } from "@/agents/dialogScreen";
import { optionWords } from "@/agents/parentControl";
import { answerQuestion, askedQuestion, noticeRefusal } from "@/autonomy/dispatch";
import { autonomyMessages } from "@/autonomy/messages";
import { messages } from "@/i18n";
import { type AgentId } from "@/ipc/pty";
import { ptySendLine } from "@/agents/appLine";
import type { McpCall } from "@/ipc/mcp";
import { oneLine, sameName } from "@/mission/mission";
import { notesTool, notesToolSpec } from "@/notes/agentTool";
import { chatLine, lineIds } from "@/engine/together/lines";
import { agentScreen, onScreen } from "@/engine/together/screen";
import { isEngineNode } from "@/engine/nodes";
import { agentMessages } from "./messages";
import { nodeNameOf, nodesStore, sessionOf } from "@/store/nodes";
import { refused, said, type ToolResult } from "./agentTools";
import { deciderMessages } from "./deciderMessages";
import { answerDialogOf, notAtPrompt, type SubAgent } from "./subAgentTools";

/**
 * The Decider's tools (`@/autonomy/decider`), its only ones: it reads and answers the waits of its workspace's
 * autonomous agents, and reads the project's notes. answer_dialog is a parent's (`./subAgentTools`) under the Decider's
 * policy; read_agent reads an autonomous agent's screen; reply_agent types one answer into an agent that ended its turn
 * on a question handed to the Decider. Nothing that edits, spawns, messages freely, runs a command in an agent or
 * switches autonomy: what it does for the user stays within answering what was asked.
 */

const t = () => messages(deciderMessages);

/** A reply is one line: longer is cut. */
export const MAX_REPLY = 2000;
/** Characters that are no text: an Escape or a newline would leave the prompt, or send the reply early. */
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/g;

/** Their specs. */
export function deciderTools() {
  const d = t().tools;
  const agent = { type: "string", description: d.agent };
  return [
    {
      name: "answer_dialog",
      description: d.answerDialog,
      inputSchema: { type: "object", properties: { agent, dialog: { type: "string", description: d.dialog }, option: { type: "string", description: d.option } }, required: ["agent"] },
    },
    {
      name: "read_agent",
      description: d.readAgent,
      inputSchema: { type: "object", properties: { agent, lines: { type: "integer", minimum: 1, maximum: 200, description: d.lines } }, required: ["agent"] },
    },
    {
      name: "reply_agent",
      description: d.replyAgent,
      inputSchema: { type: "object", properties: { agent, text: { type: "string", description: d.text } }, required: ["agent", "text"] },
    },
    notesToolSpec(),
  ];
}

/** The autonomous agent of the Decider `callerId`'s workspace that `raw` names, by id or by name; else why none. */
function autonomousNamed(callerId: string, raw: unknown): SubAgent | string {
  const r = t().refuse;
  const mine = autonomousOf(callerId);
  const names = mine.map((a) => a.name).join(", ");
  const name = typeof raw === "string" ? raw.trim() : "";
  if (!name) return r.whom(names);
  const byId = mine.find((a) => a.nodeId === name);
  if (byId) return byId;
  const found = mine.filter((a) => sameName(a.name, name));
  if (found.length > 1) return r.ambiguous(name, found.map((a) => a.nodeId).join(", "));
  return found[0] ?? r.notAutonomous(name, names);
}

function readAgent(callerId: string, args: Record<string, unknown>): ToolResult | Promise<ToolResult> {
  const agent = autonomousNamed(callerId, args.agent);
  if (typeof agent === "string") return refused(agent);
  const lines = typeof args.lines === "number" ? Math.min(200, Math.max(1, Math.floor(args.lines))) : 50;
  return onScreen(agentScreen(agent.nodeId, lines, messages(agentMessages).chat.unread), (text) => said(text || t().emptyTerminal));
}

async function replyAgent(callerId: string, args: Record<string, unknown>): Promise<ToolResult> {
  const agent = autonomousNamed(callerId, args.agent);
  if (typeof agent === "string") return refused(agent);
  const text = typeof args.text === "string" ? oneLine(args.text.replace(CONTROL, " ")).slice(0, MAX_REPLY).trim() : "";
  if (!text) return refused(t().refuse.noText);
  // Only the question handed over, while it is still the agent's last words: once per question, never new work.
  if (askedQuestion(agent.nodeId) === undefined) return refused(t().refuse.noQuestion(agent.name));
  const cli: AgentId | undefined = sessionOf(nodesStore.getState().nodes[agent.nodeId])?.agent;
  if (!cli) return refused(t().refuse.noQuestion(agent.name));
  // The checks run_command makes: at its prompt, nothing of the user's nor of dummyPlane's in the way.
  const busy = notAtPrompt(agent, cli);
  if (busy) return refused(busy);
  answerQuestion(agent.nodeId);
  const reply = `[dummyPlane] ${t().reply(text)}`;
  if (isEngineNode(agent.nodeId)) await chatLine(agent.nodeId, reply, lineIds());
  else await ptySendLine(agent.nodeId, reply);
  pulseWire(callerId, agent.nodeId);
  const line = messages(autonomyMessages).replied(nodeNameOf(nodesStore.getState().nodes[callerId]) || "Decider", agent.name, text);
  logInfo(`autonomy: ${changeDid(line)}: ${line.what}`);
  agentChanged({ agentId: callerId, workspaceId: nodesStore.getState().nodes[callerId]?.workspaceId ?? "", nodeId: agent.nodeId, text: line });
  return said(t().typed(agent.name, text));
}

/** One call of a Decider's tools, by name. */
export function deciderTool(callerId: string, name: string, args: Record<string, unknown>): Promise<ToolResult> | ToolResult {
  switch (name) {
    case "answer_dialog": {
      const agent = autonomousNamed(callerId, args.agent);
      if (typeof agent === "string") return refused(agent);
      // A No to a request stops Claude's turn, which then waits for what to do instead: its rest is handed back (`noticeRefusal`).
      const picked = (choice: string, dialog: ScreenDialog) => {
        if (dialog.kind === "permission" && /^no\b/i.test(optionWords(choice))) noticeRefusal(agent.nodeId);
        // Its answer goes to the agent along its wire (`@/autonomy/decider`): a light, never a talk wire.
        pulseWire(callerId, agent.nodeId);
      };
      return answerDialogOf(callerId, agent, args, { picked });
    }
    case "read_agent":
      return readAgent(callerId, args);
    case "reply_agent":
      return replyAgent(callerId, args);
    case "notes":
      return notesTool(callerId, false, args);
    default:
      return refused(t().refuse.notYours(name));
  }
}

/** The router's answer to a Decider's MCP call (`./router`): its tools listed, or one of them run. */
export async function deciderAnswer(call: McpCall): Promise<unknown> {
  if (call.method === "tools/list") return { tools: deciderTools() };
  return deciderTool(call.nodeId, String(call.params.name ?? ""), (call.params.arguments ?? {}) as Record<string, unknown>);
}
