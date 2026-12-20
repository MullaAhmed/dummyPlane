import { messages } from "@/i18n";
import { AGENT_IDS, type AgentId, type AgentInfo } from "@/ipc/pty";
import { deleteWarned } from "./capabilities";
import { resolveDefaultAgent } from "./defaultAgent";
import { markFor, type AgentIconComponent } from "./marks/AgentMark";
import { agentsMessages } from "./messages";

export interface AgentMeta {
  label: string;
  vendor: string;
  /** Border and logo color of the agent's terminals. */
  tint: string;
  /** The program looked for on the PATH ("" for shell and custom). */
  binary: string;
  /** The vendor's own mark, or a plain glyph where its CLI has none (`./marks/AgentMark`). */
  Icon: AgentIconComponent;
}

/** `label` and `vendor` of the three agents with words of their own are read when used, so they follow the language. */
export const AGENTS: Record<AgentId, AgentMeta> = {
  claude: { label: "Claude", vendor: "Anthropic", tint: "#e8603a", binary: "claude", Icon: markFor("claude") },
  codex: { label: "Codex", vendor: "OpenAI", tint: "#707de3", binary: "codex", Icon: markFor("codex") },
  gemini: { label: "Gemini", vendor: "Google", tint: "#5c86e0", binary: "gemini", Icon: markFor("gemini") },
  qwen: { label: "Qwen Code", vendor: "Alibaba", tint: "#a57be0", binary: "qwen", Icon: markFor("qwen") },
  cursor: { label: "Cursor (legacy CLI)", vendor: "cursor-agent", tint: "#d4d4cc", binary: "cursor-agent", Icon: markFor("cursor") },
  grok: { label: "Grok Build", vendor: "xAI", tint: "#cfd3da", binary: "grok", Icon: markFor("grok") },
  opencode: { label: "OpenCode", vendor: "sst", tint: "#77b7c0", binary: "opencode", Icon: markFor("opencode") },
  aider: { label: "Aider", vendor: "aider", tint: "#86a174", binary: "aider", Icon: markFor("aider") },
  ollama: {
    label: "Ollama",
    get vendor() {
      return messages(agentsMessages).catalog.ollamaVendor;
    },
    tint: "#ede8df",
    binary: "ollama",
    Icon: markFor("ollama"),
  },
  shell: {
    // The app's own plain terminal; the shell it runs (PowerShell, Git Bash) is a choice inside it.
    label: "Terminal",
    get vendor() {
      return messages(agentsMessages).catalog.shellVendor;
    },
    tint: "#8a8a80",
    binary: "",
    Icon: markFor("shell"),
  },
  custom: {
    get label() {
      return messages(agentsMessages).catalog.customLabel;
    },
    get vendor() {
      return messages(agentsMessages).catalog.customVendor;
    },
    tint: "#8a8a80",
    binary: "",
    Icon: markFor("custom"),
  },
};

export const AGENT_ORDER: AgentId[] = [...AGENT_IDS];

/**
 * The agents the ＋ menu says outright that nothing stops their deletes. dummyPlane's delete guard is a
 * hook of Claude Code (`src-tauri/src/agents/delete_guard.rs`); Gemini is started bare, with no role and no hook
 * of dummyPlane's. (A Codex agent is told in the night dialog, where its permission is chosen.)
 */
export const DELETES_NOT_BLOCKED: ReadonlySet<AgentId> = new Set<AgentId>(deleteWarned());

/**
 * An agent tint, kept as a name because the status pill still takes an `indigo` flag (pillOf's
 * `workingIndigo` tone). Tints are identity for an agent's icon only: frames are neutral, and
 * the status dot looks the same for every agent.
 */
export const INDIGO = "#707de3";

/** Agents that start without options: Ollama needs a model, Custom a command. */
export const AGENTS_WITHOUT_OPTIONS = AGENT_ORDER.filter((id) => id !== "ollama" && id !== "custom");

/** The Default agent, which "New console" and the ring's first wedge start: see `./defaultAgent`. */
export function defaultAgent(agents: readonly AgentInfo[]): AgentId {
  return resolveDefaultAgent(agents);
}

/** The agents that come last in every launch list, in this order: they start with a model or a command, or are no CLI. */
const LIST_END: readonly AgentId[] = ["ollama", "shell", "custom"];

/**
 * The order of the launch lists (the ＋ menu, the ring's "Other agent", the palette's "Launch …", a group's "Add
 * an agent"): the Default agent first, then the other installed CLIs by name, then those not installed by name, then
 * Ollama, Shell and Custom as always. No CLI leads by its place in the catalog (D-6). `ids`: the agents the list offers.
 */
export function launchOrder(agents: readonly AgentInfo[], ids: readonly AgentId[] = AGENT_ORDER): AgentId[] {
  const found = (id: AgentId) => agents.some((info) => info.id === id && info.available);
  const byName = (a: AgentId, b: AgentId) => AGENTS[a].label.localeCompare(AGENTS[b].label);
  const clis = ids.filter((id) => !LIST_END.includes(id));
  const lead = defaultAgent(agents);
  const installed = clis.filter(found).sort(byName);
  const first = installed.includes(lead) ? [lead] : [];
  const missing = clis.filter((id) => !found(id)).sort(byName);
  return [...first, ...installed.filter((id) => !first.includes(id)), ...missing, ...LIST_END.filter((id) => ids.includes(id))];
}
