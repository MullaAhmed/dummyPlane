import type { MissionState, ReportStatus } from "@/mission/mission";
import type { Level } from "@/mission/router";
import type { AgentState as PillState } from "@/agents/agentState";
import type { AgentState } from "@/mission/store";
import type { StepState } from "@/nodes/steps";

/**
 * dummyPlane's MCP tools speak English to every agent: names, arguments and values. Inside, the saved ids stay French
 * (`en_cours`, `faible`…); this module translates at the boundary, and still
 * takes the French values a resumed conversation may send.
 */

/** Each tool's English name → its internal (former) name. */
const TOOLS: Record<string, string> = {
  declare_steps: "declarer_etapes",
  step: "etape",
  report: "rendre_compte",
  quick_note: "quick_note",
  mission: "mission",
  propose_plan: "proposer_plan",
  team: "equipe",
  read_output: "lire_sortie",
  write: "ecrire",
  extend: "prolonger",
  interrupt: "interrompre",
  // Named after the English names were: no former name to take.
  relaunch: "relaunch",
  reassign: "reattribuer",
  merge: "fusionner",
  finish: "terminer",
  remote_control: "remote_control",
  add_tasks: "add_tasks",
  queue: "queue",
  next_task: "next_task",
  tickets: "tickets",
  notes: "notes",
  write_project_note: "write_project_note",
  delete_project_note: "delete_project_note",
  memory: "memory",
  skills: "skills",
  skill: "skill",
  suggest: "suggest",
  remember: "remember",
  forget: "forget",
  board: "board",
  spawn_agent: "spawn_agent",
  installed_extras: "installed_extras",
  make_worktree: "make_worktree",
  warm_worktree: "warm_worktree",
  open_conversation: "open_conversation",
  linked_agents: "linked_agents",
  message_agent: "message_agent",
  read_agent: "read_agent",
  link_agent: "link_agent",
  linked_boards: "linked_boards",
  add_board_card: "add_board_card",
  update_board_card: "update_board_card",
  move_board_card: "move_board_card",
  delete_board_card: "delete_board_card",
  add_board_column: "add_board_column",
  update_board_column: "update_board_column",
  delete_board_column: "delete_board_column",
  rename_board: "rename_board",
  delete_board: "delete_board",
  open_board: "open_board",
  show_output: "show_output",
  output_guide: "output_guide",
  list_presets: "list_presets",
  create_preset: "create_preset",
  update_preset: "update_preset",
  preset_guide: "preset_guide",
  draw: "draw",
  read_drawings: "read_drawings",
  erase_drawing: "erase_drawing",
  read_node: "read_node",
  list_nodes: "list_nodes",
  delete_node: "delete_node",
  create_group: "create_group",
  update_group: "update_group",
  arrange_group: "arrange_group",
  ungroup: "ungroup",
  delete_group: "delete_group",
  prioritize: "prioritize",
  stop_mission: "stop_mission",
  land: "land",
  close_agent: "close_agent",
  requeue_task: "requeue_task",
  drop_task: "drop_task",
  restore_board_card: "restore_board_card",
  clean_up_mission: "clean_up_mission",
  clean_up_leftovers: "clean_up_leftovers",
  move_card: "move_card",
  need_user: "need_user",
  pass_gate: "pass_gate",
  message_manager: "message_manager",
  message_fleet: "message_fleet",
  hand_off: "hand_off",
  run_command: "run_command",
  answer_dialog: "answer_dialog",
  browser_open: "browser_open",
  browser_tabs: "browser_tabs",
  browser_navigate: "browser_navigate",
  browser_snapshot: "browser_snapshot",
  browser_act: "browser_act",
  browser_evaluate: "browser_evaluate",
  browser_wait_for: "browser_wait_for",
  browser_screenshot: "browser_screenshot",
  browser_dialog: "browser_dialog",
  browser_close: "browser_close",
  browser_resize: "browser_resize",
};

/** The former names, for the agent that still calls one: what it is called now. */
export const RENAMED: Record<string, string> = Object.fromEntries(
  Object.entries(TOOLS)
    .filter(([english, french]) => english !== french)
    .map(([english, french]) => [french, english]),
);

/** Each tool's English argument → its internal one; unlisted arguments keep their name. */
const ARGS: Record<string, Record<string, string>> = {
  declarer_etapes: { steps: "etapes" },
  etape: { title: "titre", state: "etat" },
  rendre_compte: { summary: "resume", status: "statut" },
  proposer_plan: { name: "nom", task: "tache", subtasks: "sous_taches" },
  lire_sortie: { lines: "lignes" },
  ecrire: { text: "texte" },
  reattribuer: { subtask: "sous_tache" },
  terminer: { summary: "bilan" },
  remote_control: { on: "actif" },
  hand_off: { title: "titre", brief: "consigne", level: "niveau" },
  spawn_agent: { level: "niveau" },
};
const SUBTASK_ARGS: Record<string, string> = { title: "titre", brief: "consigne", level: "niveau", group: "groupe" };
/**
 * What agents naturally pass in place of an argument (internal names): taken for it when the argument itself is not
 * given. Only where it is unambiguous: `write` has no other text than the one it types (message_agent's is `text` too).
 */
const ARG_ALIASES: Record<string, Record<string, string>> = { ecrire: { message: "texte" } };

const STEP_IN: Record<string, StepState> = { in_progress: "en_cours", done: "fait", failed: "echec" };
const REPORT_IN: Record<string, ReportStatus> = { done: "termine", blocked: "bloque", failed: "echec" };
const LEVEL_IN: Record<string, Level> = { low: "faible", medium: "moyen", high: "eleve", extreme: "extreme" };
const AGENT_IN: Record<string, string> = { new: "nouveau" };
const TARGET_IN: Record<string, string> = { all: "tous", me: "moi" };

/** An English value, else the value as sent (a French one is still understood). */
const valueIn = (table: Record<string, string>, value: unknown) =>
  typeof value === "string" && Object.prototype.hasOwnProperty.call(table, value.toLowerCase()) ? table[value.toLowerCase()] : value;

function renamed(args: Record<string, unknown>, names: Record<string, string>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(args).map(([key, value]) => [names[key] ?? key, value]));
}

/**
 * The internal name and arguments of a call; an unknown or former name gives
 * an empty name (the router answers it).
 */
export function internalCall(name: string, raw: Record<string, unknown>): { name: string; args: Record<string, unknown> } {
  const internal = Object.prototype.hasOwnProperty.call(TOOLS, name) ? TOOLS[name] : "";
  if (!internal) return { name: "", args: raw };
  const args = renamed(raw, ARGS[internal] ?? {});
  for (const [alias, target] of Object.entries(ARG_ALIASES[internal] ?? {})) {
    if (args[alias] !== undefined && args[target] === undefined) {
      args[target] = args[alias];
      delete args[alias];
    }
  }
  if (internal === "etape") args.etat = valueIn(STEP_IN, args.etat);
  if (internal === "rendre_compte") args.statut = valueIn(REPORT_IN, args.statut);
  if (internal === "reattribuer") args.agent = valueIn(AGENT_IN, args.agent);
  if ((internal === "hand_off" || internal === "spawn_agent") && args.niveau !== undefined) args.niveau = valueIn(LEVEL_IN, args.niveau);
  if (internal === "remote_control" && Array.isArray(args.agents)) args.agents = args.agents.map((target) => valueIn(TARGET_IN, target));
  if (internal === "proposer_plan" && Array.isArray(args.sous_taches)) {
    args.sous_taches = args.sous_taches.map((item) => {
      if (typeof item !== "object" || item === null) return item;
      const task = renamed(item as Record<string, unknown>, SUBTASK_ARGS);
      task.agent = valueIn(AGENT_IN, task.agent);
      if (task.niveau !== undefined) task.niveau = valueIn(LEVEL_IN, task.niveau);
      return task;
    });
  }
  if (internal === "add_tasks" && Array.isArray(args.tasks)) {
    args.tasks = args.tasks.map((item) => {
      if (typeof item !== "object" || item === null) return item;
      const task = renamed(item as Record<string, unknown>, SUBTASK_ARGS);
      if (task.niveau !== undefined) task.niveau = valueIn(LEVEL_IN, task.niveau);
      return task;
    });
  }
  return { name: internal, args };
}

const MISSION_OUT: Record<MissionState, string> = { redaction: "drafting", plan: "plan", lancement: "launching", en_cours: "running", terminee: "finished" };
const STEP_OUT: Record<StepState, string> = { a_venir: "pending", en_cours: "in_progress", fait: "done", echec: "failed" };
const REPORT_OUT: Record<ReportStatus, string> = { termine: "done", bloque: "blocked", echec: "failed" };
const AGENT_OUT: Record<AgentState, string> = { travaille: "working", attend: "waiting", inactif: "idle", arrêté: "stopped" };
const LEVEL_OUT: Record<Level, string> = { faible: "low", moyen: "medium", eleve: "high", extreme: "extreme" };

export const outMission = (state: MissionState) => MISSION_OUT[state];
export const outStep = (state: StepState) => STEP_OUT[state];
export const outReport = (status: ReportStatus) => REPORT_OUT[status];
/** `restarting`: its terminal is being started again, its old process gone; it reads as stopped otherwise, which it is not. */
export const outAgentState = (state: AgentState, restarting = false) => (restarting ? "restarting" : AGENT_OUT[state]);
/**
 * The canvas pill's reading of an agent in the tools' words: a starting agent (its agent not up yet) reads "starting",
 * a resting one "idle", and one resting on its last report says that report ("done", "blocked", "failed"), as its pill does.
 */
const PILL_OUT: Record<Exclude<PillState, "done">, string> = {
  starting: "starting",
  active: "starting",
  working: "working",
  waiting: "waiting",
  ready: "idle",
  left: "stopped",
  stopped: "stopped",
};
export const outPillState = (state: PillState, report?: string, restarting = false) =>
  restarting ? "restarting" : state === "done" ? (report ?? "done") : PILL_OUT[state];
export const outLevel = (level: Level) => LEVEL_OUT[level];
/** A plan's agent: a linked agent's name, or "new". */
export const outAgent = (agent: string) => (agent === "nouveau" ? "new" : agent);
