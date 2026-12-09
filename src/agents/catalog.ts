import { messages } from "@/i18n";
import { AGENT_IDS, type AgentId, type AgentInfo } from "@/ipc/pty";
import { deleteWarned } from "./capabilities";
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
  cursor: { label: "Cursor", vendor: "cursor-agent", tint: "#d4d4cc", binary: "cursor-agent", Icon: markFor("cursor") },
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
    label: "Shell",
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

/** The agent of "New console": the first available of Claude, Codex, Shell. */
export function defaultAgent(agents: readonly AgentInfo[]): AgentId {
  for (const id of ["claude", "codex"] as const) {
    if (agents.some((agent) => agent.id === id && agent.available)) return id;
  }
  return "shell";
}
