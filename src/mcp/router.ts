import { listedPresetsOf } from "@/agents/spawnPreset";
import { messages } from "@/i18n";
import { mcpReply, onMcpCall, type McpCall } from "@/ipc/mcp";
import { NOTE_WRITE_TOOLS, noteWriteTool, noteWriteTools, notesTool, notesToolSpec } from "@/notes/agentTool";
import { MEMORY_WRITE_TOOLS, memoryTool, memoryToolSpec, memoryWriteTool, memoryWriteTools } from "@/memory/agentTool";
import { missionOf } from "@/mission/store";
import { SKILL_TOOLS, skillTool, skillToolSpecs } from "@/skills/agentTool";
import { isManagerRecord, nodesStore, sessionOf, terminalOf } from "@/store/nodes";
import {
  AGENT_ONLY,
  agentTools,
  declareSteps,
  installedExtrasSpec,
  installedExtrasTool,
  keepsQuickNote,
  markStep,
  quickNoteSpec,
  quickNoteTool,
  refused,
  reportTool,
  spawnAgentSpec,
  spawnAgentTool,
} from "./agentTools";
import { BOARD_TOOLS, boardTool, boardTools } from "./boardTools";
import { BROWSER_TOOLS, browserTool, browserToolSpecs, installBrowserEvents } from "./browserTools";
import { DRAW_TOOLS, drawTool, drawTools } from "./drawTools";
import { FLEET_LINK_TOOLS, fleetLinkTools, linkTool, linkTools } from "./linkTools";
import { NODE_TOOLS, nodeEditTool, nodeEditTools } from "./nodeEdits";
import { outputGuideSpec, outputGuideTool, outputTools, readNodeSpec, readNodeTool, showOutputTool } from "./nodeTools";
import { agentMessages } from "./messages";
import { FLEET_ONLY, fleetTool, fleetTools, MANAGER_ONLY, managerTool, managerTools, runsTheOldWay } from "./fleetTools";
import { internalCall, RENAMED } from "./protocol";
import { handOffTool, handOffTools } from "./handOff";
import { SUB_AGENT_TOOLS, subAgentTool, subAgentTools } from "./subAgentTools";
import { presetTool, presetTools } from "./presetTools";
import { SUGGEST_TOOLS, suggestTool, suggestTools } from "./suggestTools";
import { deciderAnswer } from "./deciderTools";
import { makeWorktreeSpec, makeWorktreeTool, warmWorktreeSpec, warmWorktreeTool } from "./worktreeTool";
import { openConversationSpec, openConversationTool } from "./conversationTool";

const t = () => messages(agentMessages).router;

/**
 * The interface's answer to one MCP call of a node, by its kind and role:
 * a Fleet plans and babysits its board, a mission's Manager runs the board with the team, an agent works.
 */
export async function answer(call: McpCall): Promise<unknown> {
  const record = nodesStore.getState().nodes[call.nodeId];
  const fleet = record?.kind === "fleet";
  const manager = isManagerRecord(record);
  // A Decider answers for the user with its own few tools (`./deciderTools`), never an agent's.
  if (terminalOf(record)?.decider) return deciderAnswer(call);
  if (call.method === "tools/list") {
    // Remote Control is Claude's: a fleet on another CLI is not offered it. spawn_agent is every session's but the
    // Manager's (its team starts from the queue), as listed once per session. The team's tools are a Fleet's only
    // while it runs a mission launched before Managers existed. A Fleet shows outputs (show_output) as an agent does;
    // a Manager has only the guide, since its summary is its finish's.
    const claude = sessionOf(record)?.agent !== "codex";
    // The presets of its repo (Claude sub-agents only), read once as the list is: a preset made later is taken by
    // spawn_agent's handler at once, and listed in the next session's description.
    const repo = fleet || !manager ? await listedPresetsOf(call.nodeId) : undefined;
    const own = fleet
      ? [...fleetTools({ legacy: runsTheOldWay(missionOf(record)), claude }), spawnAgentSpec(true, repo), installedExtrasSpec(repo), ...fleetLinkTools(), ...boardTools(), ...outputTools(), ...drawTools(), ...nodeEditTools(), ...noteWriteTools(), ...memoryWriteTools(), ...skillToolSpecs(), ...suggestTools()]
      : manager
        ? [...managerTools(), outputGuideSpec()]
        : // quick_note: a top agent's only, the user's own (a sub-agent's task is its parent's to show).
          [...agentTools(repo), makeWorktreeSpec(), warmWorktreeSpec(), openConversationSpec(), ...(keepsQuickNote(call.nodeId) ? [quickNoteSpec()] : []), ...linkTools(), ...boardTools(), ...outputTools(), ...drawTools(), ...nodeEditTools(), ...noteWriteTools(), ...presetTools(), ...memoryWriteTools(), ...skillToolSpecs(), ...suggestTools()];
    // hand_off: every ordinary agent has it, wired to a Fleet yet or not (never a Fleet, a Manager or a mission's team).
    // run_command and answer_dialog: every role acts on its own sub-agents (a Manager on its team, a Fleet also on its Manager).
    // browser_*: a chat of the engine has them while the built-in browser is on (Windows, WebView2).
    const browser = fleet || manager ? [] : await browserToolSpecs(call.nodeId);
    return { tools: [...own, ...browser, ...subAgentTools(), ...handOffTools(call.nodeId), readNodeSpec(), notesToolSpec(), memoryToolSpec()] };
  }
  const asked = String(call.params.name ?? "");
  const { name, args } = internalCall(asked, (call.params.arguments ?? {}) as Record<string, unknown>);
  // A conversation resumed from before the English names may still call a former one.
  if (!name) return refused(Object.prototype.hasOwnProperty.call(RENAMED, asked) ? t().renamed(RENAMED[asked]) : t().unknown(asked));
  // Read-only and for all: the caller's project comes from the base, it may not be the one on screen.
  if (name === "notes") return notesTool(call.nodeId, fleet, args);
  // The project's memory, read by every role: the user's instructions, what agents learned, the notes' names.
  if (name === "memory") return memoryTool(call.nodeId, fleet, args);
  // The project's skills, read by an agent and a Fleet (a Manager runs the board and follows none): every folder's.
  if (!manager && SKILL_TOOLS.has(name)) return (await skillTool(call.nodeId, name, args)) ?? refused(t().unknown(asked));
  // A link the user pasted is theirs to hand over: any agent, any fleet reads it, with no wire.
  if (name === "read_node") return readNodeTool(args, call.nodeId);
  // A fleet writes its summary in OpenUI Lang too (finish): the guide is for all.
  if (name === "output_guide") return outputGuideTool();
  // A parent's hold on its own sub-agents, whatever its role: each checks who it acts on (`./subAgentTools`).
  if (SUB_AGENT_TOOLS.has(name)) return (await subAgentTool(call.nodeId, name, args)) ?? refused(t().unknown(asked));
  // A Fleet's sub-agent is a regular agent in its own terminal, for work beside its mission's queue.
  if (fleet && name === "spawn_agent") return spawnAgentTool(call.nodeId, args);
  if (fleet && name === "installed_extras") return installedExtrasTool(call.nodeId);
  // The agents the user wired to it: listed, messaged and read as an agent's linked ones are (link_agent stays an agent's).
  if (fleet && FLEET_LINK_TOOLS.has(name)) return linkTool(call.nodeId, name, args) ?? refused(t().unknown(asked));
  // Its results too go in an output beside its own node, not in an agent opened to draw one (show_output is in AGENT_ONLY for the rest).
  if (fleet && name === "show_output") return showOutputTool(call.nodeId, args);
  // The boards the user wired to an agent or a Fleet: theirs to read, and to add cards to or move them on (refused on a mission's own);
  // and open_board, a board of their own opened beside them and wired to them. A Manager has neither: its board is the mission's.
  if (fleet && BOARD_TOOLS.has(name)) return boardTool(call.nodeId, name, args) ?? refused(t().unknown(asked));
  // Its drawings on the canvas, beside its own node, as an agent's beside its terminal. A Manager has none: its board is its surface.
  if (fleet && DRAW_TOOLS.has(name)) return drawTool(call.nodeId, name, args) ?? refused(t().unknown(asked));
  // The nodes of its canvas, beside its own node: listed, and (with the cards of later tools) edited. A Manager has none.
  if (fleet && NODE_TOOLS.has(name)) return nodeEditTool(call.nodeId, name, args) ?? refused(t().unknown(asked));
  // The project's notes, written and deleted in the project of its own node, as an agent does. A Manager has none.
  if (fleet && NOTE_WRITE_TOOLS.has(name)) return noteWriteTool(call.nodeId, name, args) ?? refused(t().unknown(asked));
  // What agents learned, saved and deleted as an agent does. A Manager reads the memory and writes none of it.
  if (fleet && MEMORY_WRITE_TOOLS.has(name)) return memoryWriteTool(call.nodeId, name, args) ?? refused(t().unknown(asked));
  // Its suggestions for the harness (a fleet type for a team it keeps planning), as an agent's. A Manager suggests nothing.
  if (fleet && SUGGEST_TOOLS.has(name)) return suggestTool(call.nodeId, name, args) ?? refused(t().unknown(asked));
  if (fleet) return AGENT_ONLY.has(name) ? refused(t().agentsOnly) : fleetTool(call.nodeId, name, args);
  // Before any agent's tool: a Manager neither reports nor spawns, its team's agents start from the queue.
  if (manager) return managerTool(call.nodeId, name, args);
  if (!terminalOf(record)) return refused(t().gone);
  if (MANAGER_ONLY.has(name)) return refused(t().managerOnly);
  if (FLEET_ONLY.has(name)) return refused(t().fleetOnly);
  // The tabs of its own chat in the built-in browser: an agent of the engine drives them over CDP.
  if (BROWSER_TOOLS.has(name)) {
    // The agent's call id, when its client sends it: the guard's ticket for this very call is the one spent.
    const meta = (call.params as { _meta?: Record<string, unknown> })._meta;
    const callId = typeof meta?.["claudecode/toolUseId"] === "string" ? (meta["claudecode/toolUseId"] as string) : undefined;
    return (await browserTool(call.nodeId, name, args, callId)) ?? refused(t().unknown(asked));
  }
  switch (name) {
    case "declarer_etapes":
      return declareSteps(call.nodeId, args);
    case "etape":
      return markStep(call.nodeId, args);
    case "rendre_compte":
      return reportTool(call.nodeId, args);
    case "quick_note":
      return quickNoteTool(call.nodeId, args);
    case "spawn_agent":
      return spawnAgentTool(call.nodeId, args);
    case "installed_extras":
      return installedExtrasTool(call.nodeId);
    case "make_worktree":
      return makeWorktreeTool(call.nodeId, args);
    case "warm_worktree":
      return warmWorktreeTool(call.nodeId, args);
    case "open_conversation":
      return openConversationTool(call.nodeId, args);
    case "hand_off":
      return handOffTool(call.nodeId, args);
    case "show_output":
      return showOutputTool(call.nodeId, args);
    default:
      return linkTool(call.nodeId, name, args) ?? boardTool(call.nodeId, name, args) ?? drawTool(call.nodeId, name, args) ?? nodeEditTool(call.nodeId, name, args) ?? noteWriteTool(call.nodeId, name, args) ?? presetTool(call.nodeId, name, args) ?? memoryWriteTool(call.nodeId, name, args) ?? suggestTool(call.nodeId, name, args) ?? refused(t().unknown(asked));
  }
}

/** A handler slower than this is logged: Rust gives up on a call after 30 s ("dummyPlane is not responding"). */
const SLOW_MS = 2000;

/** What Rust can take as a reply: JSON. `undefined` or a cycle would make `mcp_reply` itself fail, and the call time out. */
export function replyable(result: unknown): unknown {
  try {
    if (result !== undefined && JSON.stringify(result) !== undefined) return result;
  } catch (error) {
    return refused(t().failed(String(error)));
  }
  return refused(t().failed("empty answer"));
}

/** One call, always answered: a failure of the tool, of its answer's shape, or of the reply itself included. */
export async function handleCall(call: McpCall, reply: (callId: number, result: unknown) => Promise<void> = mcpReply) {
  const started = Date.now();
  let result: unknown;
  try {
    result = await answer(call);
  } catch (error) {
    result = refused(t().failed(String(error)));
  }
  const took = Date.now() - started;
  if (took > SLOW_MS) console.warn(`mcp ${call.method} ${String(call.params.name ?? "")} for ${call.nodeId} took ${took} ms`);
  try {
    await reply(call.callId, replyable(result));
  } catch (error) {
    // A reply that failed is tried once more, in a form that cannot fail on its content.
    console.error(`mcp reply ${call.callId} failed`, error);
    await reply(call.callId, refused(t().failed(String(error)))).catch((again: unknown) => console.error(`mcp reply ${call.callId} lost`, again));
  }
}

/** For the app's whole life: every call gets an answer, a failure included. */
export async function installMcp() {
  // A page dialog is known from its event only: listened to from the start, not from the first browser call.
  void installBrowserEvents().catch(() => undefined);
  await onMcpCall((call) => void handleCall(call));
}
