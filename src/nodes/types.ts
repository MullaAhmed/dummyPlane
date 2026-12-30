import { readPresetMissing, type PresetMissing } from "@/agentPresets/types";
import { FLEET_CAPABLE } from "@/fleet/capable";
import { readExtensionChoice, type ExtensionChoice } from "@/ipc/claudeExtensions";
import type { IssueState } from "@/ipc/github";
import { readSubagentExtras, type SubagentExtras } from "@/ipc/subagentExtras";
import { AGENT_IDS, MANAGER_ROLE, STORED_FLEET_ROLE, type AgentId, type OllamaLaunch, type Permission, type ShellKind } from "@/ipc/pty";
import { readMission, type Mission } from "@/mission/mission";
import { readEffort, type EffortLevel } from "@/mission/router";
import { cutWhole } from "@/lib/cut";
import { readZoom } from "./output/zoom";
import { readSteps, settledSteps, type Step } from "./steps";

/** Content of a terminal node. */
/** Where an agent works: the top folder of a checkout, and the conversation that went there (none for a chat, which has one). */
export interface Workplace {
  folder: string;
  sessionId?: string;
}

export interface TerminalPayload {
  /** Full title: tooltip of the header, and the session name given to Claude. */
  title: string;
  /** Mythological first name shown in the header ("" until one is given). */
  name: string;
  agent: AgentId;
  cwd: string;
  shell: ShellKind;
  /** Used by the "custom" agent only. */
  command: string;
  /**
   * The conversation of its CLI, whichever it is (one field since AN-3b; stored nodes of before name the CLI's own,
   * `claudeSessionId` and `codexSessionId`, and are read into it). Claude, Gemini and Grok Build are started on an id
   * dummyPlane gives them (`startsWithOwnId`); Codex names its thread once it saved it, and the terminal learns it.
   */
  sessionId?: string;
  ollama?: OllamaLaunch;
  /** The steps its agent declared. */
  steps?: Step[];
  /**
   * A fleet's session, or a mission's Manager; absent for an agent. Stored data: see
   * `STORED_FLEET_ROLE` and `MANAGER_ROLE`.
   */
  role?: typeof STORED_FLEET_ROLE | typeof MANAGER_ROLE;
  /** A Manager's Fleet: the node whose mission it runs (`@/mission/manager`). */
  fleet?: string;
  /** Claude starts with Remote Control. */
  remoteControl?: boolean;
  /** Claude's model, chosen by a mission's router or in the edit panel. */
  model?: string;
  /**
   * Its model router switch (its header, its edit panel), set: on routes this agent, off vetoes the router for it
   * and all it spawns; unset, it follows the setting above it, its mission's Fleet's, its spawner's, else the global
   * one (`@/mission/routerState`). Routed, a sub-task with a level starts it on the model that level names on its
   * CLI, and so does each sub-agent it opens; a sub-task without a level leaves `model` as it is. Not routed (set
   * off, or off by what it follows), a mission's sub-task leaves `model` as it is, through the mission and after it
   * (`restartIn`). It is not a launch setting: switching it never offers a restart. Saved data from before the global
   * setting has only `true`.
   */
  router?: boolean;
  /** Claude's effort level (`--effort`), chosen in the edit panel; absent: Claude's own (its settings, the model's default). */
  effort?: EffortLevel;
  /**
   * Claude's output style, chosen in the edit panel; absent: Claude's own. A style of Claude's is named in its settings
   * file at each launch; `skill:<plugin id>` is a plugin's ruleset, told to the session instead. An agent's only.
   */
  outputStyle?: string;
  /** What its mission lets it do unasked; on a fleet's session, its night. */
  permission?: Permission;
  /** A fleet's session that reads its night's tickets in Linear, through Linear's own server. */
  linear?: true;
  /** The Claude profile this terminal started with; absent: the default account. */
  accountId?: string;
  /** A command to run once, an install: only an explicit gesture runs it again. */
  oneShot?: boolean;
  /** Node id of the terminal whose agent spawned this one (spawn_agent). */ spawnedBy?: string;
  /** The title of the step of its spawner's frieze that this sub-agent carries (spawn_agent's `step`): its report settles it. */
  forStep?: string;
  /**
   * The cards it carries, in the order their work was handed to it (spawn_agent's or message_agent's `card`, or its name
   * put on a card in progress): its reports move them (`@/kanban/carriedCards`). `workCards` reads those still under way.
   */
  forCards?: CarriedCard[];
  /**
   * The task its spawner gave it (spawn_agent), its start only: said in a line under its name (`@/agents/taskSummary`).
   * New work its spawner gives it once it reported (message_agent) takes its place (`@/mcp/linkTools`).
   */
  task?: string;
  /**
   * Its title names a task it has finished: its spawner gave it new work with message_agent and no title. Its line
   * says its task instead (`spawnedTask`); the title stays, as its Claude session's name does.
   */
  staleTitle?: true;
  /**
   * The title the app made from the person's first message, which the agent's first quick note may still replace
   * (`@/agents/workLine`); "" once that note has come. Absent: no title was made.
   */
  autoTitle?: string;
  /**
   * A Manager: a sub-agent opened with spawn_agent's role "manager", or an agent the user switched to it in its Edit
   * tab. An ordinary agent with all its tools, which runs its work through others; it never sleeps. No mission's
   * Manager (`role`).
   */
  coordinator?: true;
  /** The user switched "Manager" off, or undid it: their words no longer turn it on (`@/agents/manager`). */
  coordinatorOff?: true;
  /**
   * Autonomous mode, switched in its Edit tab (`@/autonomy`): its waits go to its workspace's Decider, who answers what
   * the dialog policy lets an agent answer. The user's switch alone; absent, off.
   */
  autonomous?: true;
  /** Its workspace's Decider (`@/autonomy/decider`): it answers for the autonomous agents, recognised by this mark, not its name. */
  decider?: true;
  /**
   * Opened by a chat of the engine on another CLI's terminal, or by such a one: its permission is at most what the chat may
   * do (`@/engine/together/spawnChat` holdUnderChat), and its Ask really asks, whatever the user's own settings of its CLI say.
   */
  underChat?: true;
  /**
   * Its agent was started by hand in this Shell terminal (`./terminal/shellAgent`): the process it runs is the shell,
   * which dummyPlane started, and the agent in it is the user's own, with none of the terminal's settings, hooks or
   * tools. Its next launch starts the agent with them, on this conversation when it is known. Read only to follow
   * what the user runs in that shell next; dropped when the agent is chosen by hand, or launched.
   */
  fromShell?: true;
  /** Shrunk to a card: its process and screen go on (`./terminal/minimize.ts`). */
  minimized?: boolean;
  /** Its height before it was minimized, given back when it expands. */
  expandedHeight?: number;
  /** Its width before it was minimized, given back when it expands. */
  expandedWidth?: number;
  /** Its chat card is grown for a question that waits: what it goes back to (`./terminal/askRoom.ts`). */
  askRoom?: AskRoom;
  /** What its agent last said with `report`, shown on its card. */
  lastReport?: TerminalReport;
  /**
   * A finished sub-agent whose process dummyPlane stopped to free its memory (`@/agents/finishedStop`): its card
   * still reads its report, "Resume all" leaves it stopped, and new work or an expand starts it again on its own
   * conversation. Cleared once its process runs again.
   */
  stoppedFinished?: true;
  /**
   * An agent whose process dummyPlane stopped once it had rested idle, with nothing running behind it
   * (`@/agents/idleStop`): asleep as a finished one (`isAsleep`), "Resume all" leaves it stopped, and a message, an
   * expand or a click starts it again on its own conversation. Cleared once its process runs again.
   */
  stoppedIdle?: true;
  /** Its message bar, folded unless the user opened it (an agent's foot). */
  inputOpen?: boolean;
  /** Claude only: the skills, plugins, MCP servers and subagents it turns off or on, read at its next launch. */
  extensions?: ExtensionChoice;
  /**
   * A sub-agent's, Claude or Codex: the skills, MCP servers and plugins its spawner picked for it with spawn_agent,
   * read at each of its launches (a restart, a resume) as at its first. A kind left out is its CLI's defaults.
   */
  extras?: SubagentExtras;
  /**
   * The agent preset it started from (`@/agentPresets`), read from its project's presets at each launch: the
   * preset first, then this terminal's own switches on top (its model, effort, permission and `extensions`). Claude
   * agents only: a fleet's session or a Manager (`role`) ignores it.
   */
  presetId?: string;
  /**
   * Folders its Claude may read and write beyond its own (`--add-dir`): a typed mission's scratch folder, given to its
   * Manager and team agents when they are made and to their sub-agents after them (`@/mission/fleetType`).
   */
  addDirs?: string[];
  /** What its preset names and its latest launch went without (a plugin not installed, a command not on the PATH). */
  presetMissing?: PresetMissing[];
  /** What of the project's setup its latest launch went without, as the user had not approved it: said in its report. */
  wentWithout?: string;
  /** With `wentWithout`, set and cleared with it (`nodes/wentWithout.ts`): one of them may refuse a call, and what it checks is unchecked for this agent. */
  withoutRefuses?: boolean;
  /** With `wentWithout`: the app could not read its own approvals, and left out all it could not tell. The user may well have approved it. */
  withoutFault?: boolean;
  /** git did not say at its latest launch which subfolders have skills: one nobody looked at may be in use. Beside `wentWithout` or alone. */
  skillsUnsearched?: boolean;
  /**
   * The launch settings its latest process started with, kept when it starts (`startSession`). Its process outlives
   * a webview reload, so this is stored with the node: while it runs, a setting changed since (its folder above all)
   * is still offered a restart after a reload. Read only while it runs: a stopped terminal starts with what is stored.
   * Its folder is where its Claude runs: a folder that a `claude` started by hand runs in, made the terminal's
   * (`folderAdoption`), is written here too, so no restart is offered to take it there.
   */
  launched?: LaunchSettings;
  /** The checkout its agent works in, as its tool calls say (`./terminal/worktree` keepWorkplace): what its foot names. */
  worksIn?: Workplace;
  /**
   * A chat run by the engine (`@/engine`), drawn as a conversation instead of a terminal. It stays a terminal node so
   * links, boards, groups and names work as for any agent, but no PTY ever starts for it: its process is the engine's.
   */
  engine?: EngineChat;
  /**
   * A chat in terminal view (`@/engine/continueAsTerminal`): its engine side moved aside while its conversation goes on in
   * its CLI, in a terminal, so that every check of `engine` reads it as the terminal it is now. It has then its `sessionId`,
   * `underChat` and the `permission` its mode allows (`TERMINAL_PERMISSION`), and its CLI runs in this mode as Claude's own.
   * Back in chat view (`@/engine/continueAsChat`) it is the chat's `engine` again. Never beside `engine`.
   */
  chatAside?: EngineChat;
}

export type ChatMode = "asks" | "edits" | "auto" | "plan";

/** The engine's side of a chat: the thread dummyPlane made for it, and the model it launches with. */
export interface EngineChat {
  threadId: string;
  model: string;
  /** How it asks before it acts; `asks` when absent. A person's choice, or a sub-agent's from its parent. */
  mode?: ChatMode;
  /** The mode picked while it worked, sent once it rests (`engine/chatModePicker.ts`). */
  next?: ChatMode;
  effort?: string;
  /** Fast and Ultracode, as picked for it; what its model does not have goes unsent (`@/agents/engineModels`). */
  fast?: boolean;
  ultracode?: boolean;
  /** Whether its model thinks first, the same way; absent: it does. */
  thinking?: boolean;
  /** Its context window, by the engine's name for it, the same way. */
  contextWindow?: string;
  /** The provider instance it was launched on: its kit (`engine/engine.ts`). */
  instance?: string;
  /** What of its choices the person said to start without, `kind:name`. */
  skip?: string[];
  /** The engine had the thread once: from then on, one it does not have was deleted, and is never launched anew. */
  launched?: true;
  /**
   * Its agent's own Claude session, once the engine named it (after its first turn): what its terminal view resumes, with
   * the engine gone too.
   */
  sessionId?: string;
  /** In terminal view (`TerminalPayload.chatAside`): when it went there, ISO. What its CLI says from then on is its visit's. */
  asideAt?: string;
  /** Its visits to its terminal view, oldest first: each one marker row of its chat (`@/engine/continueAsChat`). */
  visits?: TerminalVisit[];
  /** The conversation this chat was on before it turned to this one (`/resume`, `/clear`: `@/engine/switchConversation`). */
  earlier?: { threadId: string; at: number };
  /** The visits of the conversations it turned away from, by thread: its rows again when it comes back to one. */
  left?: Record<string, TerminalVisit[]>;
}

/** A chat's stay in its terminal view, as its chat shows it once back: one row, the words its CLI's transcript holds. */
export interface TerminalVisit {
  /** When the first and the last of its turns were written, ISO; when it went and came back, for one with none. */
  from: string;
  to: string;
  turns: number;
  text: string;
}

const readVisit = (raw: unknown): TerminalVisit[] => {
  if (typeof raw !== "object" || raw === null) return [];
  const r = raw as Record<string, unknown>;
  if (typeof r.from !== "string" || typeof r.to !== "string" || typeof r.text !== "string") return [];
  return [{ from: r.from, to: r.to, turns: typeof r.turns === "number" && Number.isInteger(r.turns) && r.turns >= 0 ? r.turns : 0, text: r.text }];
};

const readEarlier = (raw: unknown): EngineChat["earlier"] => {
  const r = (raw ?? {}) as Record<string, unknown>;
  return typeof r.threadId === "string" && r.threadId && typeof r.at === "number" ? { threadId: r.threadId, at: r.at } : undefined;
};

const readLeft = (raw: unknown): Record<string, TerminalVisit[]> =>
  Object.fromEntries(Object.entries((typeof raw === "object" && raw) || {}).flatMap(([thread, visits]) => (Array.isArray(visits) && visits.flatMap(readVisit).length > 0 ? [[thread, visits.flatMap(readVisit)]] : [])));

/** A stored engine chat; undefined without its thread or its model, which a chat cannot run without. */
export function readEngineChat(raw: unknown): EngineChat | undefined {
  if (typeof raw !== "object" || raw === null) return undefined;
  const r = raw as Record<string, unknown>;
  if (typeof r.threadId !== "string" || !r.threadId || typeof r.model !== "string" || !r.model) return undefined;
  const known = (value: unknown) => (["asks", "edits", "auto", "plan"] as const).find((one) => one === value);
  const mode = known(r.mode);
  const next = known(r.next);
  return {
    threadId: r.threadId,
    model: r.model,
    ...(mode ? { mode } : {}),
    ...(next ? { next } : {}),
    ...(typeof r.effort === "string" && r.effort ? { effort: r.effort } : {}),
    ...(typeof r.fast === "boolean" ? { fast: r.fast } : {}),
    ...(typeof r.ultracode === "boolean" ? { ultracode: r.ultracode } : {}),
    ...(typeof r.thinking === "boolean" ? { thinking: r.thinking } : {}),
    ...(typeof r.contextWindow === "string" && r.contextWindow ? { contextWindow: r.contextWindow } : {}),
    ...(typeof r.instance === "string" && r.instance ? { instance: r.instance } : {}),
    ...(Array.isArray(r.skip) ? { skip: r.skip.filter((one): one is string => typeof one === "string") } : {}),
    ...(r.launched === true ? { launched: true as const } : {}),
    ...(typeof r.sessionId === "string" && r.sessionId ? { sessionId: r.sessionId } : {}),
    ...(typeof r.asideAt === "string" && r.asideAt ? { asideAt: r.asideAt } : {}),
    ...(readEarlier(r.earlier) ? { earlier: readEarlier(r.earlier) } : {}),
    ...(Object.keys(readLeft(r.left)).length > 0 ? { left: readLeft(r.left) } : {}),
    ...(Array.isArray(r.visits) && r.visits.flatMap(readVisit).length > 0 ? { visits: r.visits.flatMap(readVisit) } : {}),
  };
}

/**
 * What a launch reads from a terminal's payload: a running terminal keeps the values it started with.
 * Not the title: Claude gets it only when a new conversation starts (`-n`), and "Restart now" resumes the
 * one it has; the other agents never get it. A title changed while it runs is no reason to restart.
 */
export interface LaunchSettings {
  cwd: string;
  shell: string;
  /** Only a Custom terminal runs its command; the others ignore it. */
  command: string;
  /** Claude only, like the next three: its `--model`, "" for the model Claude picks itself. */
  model: string;
  /** `--effort`, "" for Claude's own level. */
  effort: string;
  /**
   * `--permission-mode`, "" for none. Not the same launch as "ask": any permission given also blocks
   * `git push` in the session's settings (`apply_permission`), none leaves Claude as the user set it up.
   */
  permission: string;
  /** The profile whose folder it starts with, "" for the default account. */
  accountId: string;
  /**
   * Its conversation in that folder, kept aside when a move took the terminal elsewhere while it ran: a move
   * back gives it again, so the next launch resumes the conversation that runs (`folderChange`). Not a setting
   * that offers a restart.
   */
  sessionId?: string;
  /**
   * Its agent preset as the launch read it (`presetLaunchKey`): its id and a fingerprint of what of it a launch
   * reads, so that editing the preset offers its running terminals a restart. Absent: no preset.
   */
  preset?: string;
  /** Claude's output style as the launch named it; absent: none named, Claude's own. A launch from before it has none. */
  outputStyle?: string;
}

export const LAUNCH_SETTING_KEYS = ["cwd", "shell", "command", "model", "effort", "permission", "accountId"] as const satisfies readonly (keyof LaunchSettings)[];

/** Launch settings as saved, or undefined when one of them is missing or not text (a payload from before them). */
function readLaunchSettings(raw: unknown): LaunchSettings | undefined {
  if (typeof raw !== "object" || raw === null) return undefined;
  const r = raw as Record<string, unknown>;
  if (!LAUNCH_SETTING_KEYS.every((key) => typeof r[key] === "string")) return undefined;
  const settings = Object.fromEntries(LAUNCH_SETTING_KEYS.map((key) => [key, r[key]])) as unknown as LaunchSettings;
  // `claudeSessionId` is what it was called before the one session id: only a Claude terminal ever kept one aside.
  const aside = typeof r.sessionId === "string" ? r.sessionId : r.claudeSessionId;
  if (typeof aside === "string") settings.sessionId = aside;
  if (typeof r.preset === "string" && r.preset) settings.preset = r.preset;
  if (typeof r.outputStyle === "string" && r.outputStyle) settings.outputStyle = r.outputStyle;
  return settings;
}

export type TerminalReportStatus = "done" | "blocked" | "failed";

/** A card an agent carries: the Kanban node's id and the card's. */
export interface CarriedCard {
  board: string;
  card: string;
  /** Its last report said done: the card is no work of its now, and new work on it brings the card back (`@/kanban/carriedCards`). */
  settled?: true;
}

const readCarriedCard = (raw: unknown): CarriedCard[] => {
  const r = raw as Partial<CarriedCard> | null | undefined;
  if (typeof r?.board !== "string" || !r.board || typeof r.card !== "string" || !r.card) return [];
  return [{ board: r.board, card: r.card, ...(r.settled === true ? { settled: true } : {}) }];
};

interface SceneBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** A chat card grown for a question (`./terminal/askRoom.ts`): its own box, the one it was given, and what that moved. */
export interface AskRoom {
  from: SceneBox;
  to: SceneBox;
  moved: { id: string; from: SceneBox; to: SceneBox }[];
}

function readSceneBox(raw: unknown): SceneBox | undefined {
  const { x, y, width, height } = (raw ?? {}) as Record<string, unknown>;
  const box = { x, y, width, height };
  return Object.values(box).every((side) => typeof side === "number" && Number.isFinite(side)) ? (box as SceneBox) : undefined;
}

function readAskRoom(raw: unknown): AskRoom | undefined {
  const r = (raw ?? {}) as Record<string, unknown>;
  const [from, to] = [readSceneBox(r.from), readSceneBox(r.to)];
  if (!from || !to) return undefined;
  const moved = (Array.isArray(r.moved) ? r.moved : []).flatMap((one: Record<string, unknown> | null) => {
    const [was, now] = [readSceneBox(one?.from), readSceneBox(one?.to)];
    return typeof one?.id === "string" && was && now ? [{ id: one.id, from: was, to: now }] : [];
  });
  return { from, to, moved };
}

export interface TerminalReport {
  status: TerminalReportStatus;
  /** Its words: plain text or Markdown, what lines and cards show. */
  summary: string;
  /** The summary as the agent wrote it in OpenUI Lang, when it did: what the edit panel draws. */
  ui?: string;
}

const REPORT_STATUSES = new Set<string>(["done", "blocked", "failed"]);

/**
 * The most of a spawned agent's task its payload keeps: enough for its line
 * and its tooltip, while a brief can run to pages and the payload sits in
 * every node selector and the saved scene. The whole task is in its terminal.
 */
export const MAX_STORED_TASK = 2000;

function readTerminalReport(raw: unknown): TerminalReport | undefined {
  if (typeof raw !== "object" || raw === null) return undefined;
  const r = raw as Record<string, unknown>;
  if (typeof r.status !== "string" || !REPORT_STATUSES.has(r.status) || typeof r.summary !== "string") return undefined;
  return { status: r.status as TerminalReportStatus, summary: r.summary, ...(typeof r.ui === "string" && r.ui ? { ui: r.ui } : {}) };
}

/** Content of a fleet node. */
export interface FleetPayload {
  name: string;
  /** Its Claude session, created when it is first shown. */
  session?: TerminalPayload;
  /** Its mission. */
  mission?: Mission;
  /** Its message field, folded unless the user opened it. */
  inputOpen?: boolean;
  /** Its fleet type (an id of the project's `@/fleetTypes` types, docs/design/fleets.md); absent: Generic, today's Fleet. */
  fleetTypeId?: string;
}

export const FLEET_DEFAULT_NAME = "Fleet";

/** The names a fleet got by default before it was called "Fleet": read as "Fleet", a name the user chose is kept. Stored data: they are the old names, in English and in French. */
const FORMER_DEFAULT_NAMES = new Set(["Orchestrator", "Orchestrateur"]);
const renamed = (name: string) => (FORMER_DEFAULT_NAMES.has(name.trim()) ? FLEET_DEFAULT_NAME : name);

/** Content of a file node (issue #49): a file of the project, shown read-only. */
export interface FilePayload {
  /** Relative to the project's folder. */
  path: string;
}

/** Content of an output node: what an agent showed with show_output (`@/mcp/nodeTools`), in OpenUI Lang. */
export interface OutputPayload {
  title: string;
  /** Node id of the agent's terminal that showed it: its wire's start, and where its Buttons send. */
  source: string;
  /** Its OpenUI Lang program (or Markdown), as the agent wrote it. */
  ui: string;
  /** When the agent last showed it (ms). */
  updatedAt: number;
  /**
   * The height the app last set the node to, to fit what it shows (`./output/fitHeight.ts`). While the node's element is that height,
   * it follows its content; when a person has sized it, it is another, and the node is left alone. Missing: an output from before,
   * left as it was made.
   */
  autoHeight?: number;
  /** The width the app last set the node to (`./output/size.ts`), as `autoHeight`: another width on the canvas is a person's. Missing: the width every output was made at. */
  autoWidth?: number;
  /** The agent asked for this height (show_output's `height`): the node keeps `autoHeight` and does not follow its content. */
  heightFixed?: boolean;
  /**
   * How large the output's content is drawn, apart from the canvas's zoom (`./output/zoom.ts`): 0.5 to 2, shared by its node and its tab.
   * The user's, never the agent's: an update from show_output leaves it. Missing: 100 %.
   */
  zoom?: number;
}

/** Content of a browser node (src/nodes/browser): whose browser it is. Its tabs are the engine's. */
export interface BrowserPayload {
  /** The chat's card: its node id. */
  chatId: string;
  /** The tab it showed last, by its title or address: what the node is called before the engine is asked. */
  title?: string;
}

export type NodePayload = TerminalPayload | FleetPayload | KanbanPayload | FilePayload | OutputPayload | NotePayload | BrowserPayload;

/** Reads a stored browser payload; null without its chat. */
export function readBrowserPayload(raw: unknown): BrowserPayload | null {
  if (typeof raw !== "object" || raw === null) return null;
  const { chatId, title } = raw as Record<string, unknown>;
  if (typeof chatId !== "string" || !chatId) return null;
  return { chatId, ...(typeof title === "string" && title ? { title } : {}) };
}

/** Reads a stored output payload; null without content. */
export function readOutputPayload(raw: unknown): OutputPayload | null {
  if (typeof raw !== "object" || raw === null) return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.ui !== "string") return null;
  return {
    title: typeof r.title === "string" ? r.title : "",
    source: typeof r.source === "string" ? r.source : "",
    ui: r.ui,
    updatedAt: typeof r.updatedAt === "number" && Number.isFinite(r.updatedAt) ? r.updatedAt : 0,
    ...(typeof r.autoHeight === "number" && Number.isFinite(r.autoHeight) && r.autoHeight > 0 ? { autoHeight: r.autoHeight } : {}),
    ...(typeof r.autoWidth === "number" && Number.isFinite(r.autoWidth) && r.autoWidth > 0 ? { autoWidth: r.autoWidth } : {}),
    ...(r.heightFixed === true ? { heightFixed: true } : {}),
    ...(readZoom(r.zoom) !== undefined ? { zoom: readZoom(r.zoom) } : {}),
  };
}

/**
 * Content of a quick note (src/nodes/note): plain text kept beside a terminal or a Fleet. Which node it stands
 * beside, and where, is scene data: its element's `customData.note` (`@/nodes/note/link`).
 */
export interface NotePayload {
  text: string;
}

/** The most of a note's text kept: a note is a few lines, and its payload is saved on every pause in typing. */
export const MAX_NOTE_TEXT = 20_000;

/** Reads a stored note payload; never fails: what is not text reads as an empty note. */
export function readNotePayload(raw: unknown): NotePayload {
  const text = typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>).text : undefined;
  return { text: typeof text === "string" ? text.slice(0, MAX_NOTE_TEXT) : "" };
}

/** Reads a stored file payload; null without a usable path. */
export function readFilePayload(raw: unknown): FilePayload | null {
  if (typeof raw !== "object" || raw === null) return null;
  const path = (raw as Record<string, unknown>).path;
  return typeof path === "string" && path.trim() ? { path } : null;
}
export type KanbanPriority = "none" | "low" | "medium" | "high";

export const KANBAN_PRIORITIES: readonly KanbanPriority[] = ["none", "low", "medium", "high"];

/** The GitHub issue a card mirrors; written by the GitHub sync. */
export interface KanbanGithubLink {
  repo: string;
  number: number;
  url: string;
  state: IssueState;
}

export interface KanbanCard {
  id: string;
  title: string;
  notes: string;
  /** ISO date (YYYY-MM-DD). */
  due?: string;
  priority: KanbanPriority;
  github?: KanbanGithubLink;
  /** The role of the fleet type's task this card was made for (a mission's typed card): shown as a hairline tag. */
  role?: string;
  /** What else says the task's kit, as the tag's hint: its phase and its agent preset ("Fix phase · Fixer preset"). */
  facts?: string;
  /** The mission agent working on it: shown as a chip. */
  agent?: string;
  /** Its agent reported it blocked or failed, or was closed with no report: the chip says so. */
  agentStatus?: KanbanAgentStatus;
  /** The agent that put it in progress and that nobody's report will move it for (`@/kanban/carriedCards`). Gone once it leaves that column. */
  held?: HeldCard;
}

/** `gone`: its agent's terminal was closed with no report. */
export type KanbanAgentStatus = "blocked" | "failed" | "gone";

/**
 * A card in progress that no agent's report moves: the agent that put it there (`by`, its node) says itself when it is
 * finished. `at`: when it put it there or last wrote on it. `told`: it was reminded of it once (`@/kanban/boardWatch`).
 */
export interface HeldCard {
  by: string;
  at: number;
  told?: true;
}

export interface KanbanColumn {
  id: string;
  title: string;
  cardIds: string[];
}

/** The GitHub repository a board syncs with, and optionally one of its owner's Projects (v2). */
export interface KanbanBoardLink {
  /** "owner/name". */
  repo: string;
  project?: { owner: string; number: number };
}

/** Content of a Kanban node (issue #29). */
export interface KanbanPayload {
  /** The board's name, shown in its header: set by an agent's `open_board`; a board without one is "Kanban". */
  title?: string;
  columns: KanbanColumn[];
  cards: Record<string, KanbanCard>;
  /** Set by "Link to GitHub". */
  github?: KanbanBoardLink;
  /**
   * Set by "Plan with the fleet": the fleet node planning one of its columns. Stored data: saved boards
   * keep this key under the name it had when the fleet was called the orchestrator, so it never changes.
   */
  orchestrator?: KanbanFleetLink;
  /**
   * Set when a mission made this board for itself (`@/mission/manager` makeBoard), not the user: a Fleet that has it wired
   * offers it after the boards the user attached (`@/kanban/fleetBoards` candidateBoards).
   */
  missionMade?: boolean;
}

/** A board's column handed to a fleet node. */
export interface KanbanFleetLink {
  nodeId: string;
  columnId: string;
}



/** Reads a stored fleet payload; a missing or blank name, or a former default one, becomes "Fleet". */
export function readFleetPayload(raw: unknown): FleetPayload {
  const r = typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>) : {};
  const payload: FleetPayload = { name: typeof r.name === "string" && r.name.trim() ? renamed(r.name) : FLEET_DEFAULT_NAME };
  const session = readTerminalPayload(r.session);
  // Its session carries the same default as its name and title (`fleetSession`): Claude shows the title.
  if (session && FLEET_CAPABLE.includes(session.agent)) payload.session = { ...session, name: renamed(session.name), title: renamed(session.title), role: STORED_FLEET_ROLE };
  const mission = readMission(r.mission);
  if (mission) payload.mission = mission;
  if (r.inputOpen === true) payload.inputOpen = true;
  if (typeof r.fleetTypeId === "string" && r.fleetTypeId.trim()) payload.fleetTypeId = r.fleetTypeId.trim();
  return payload;
}

const SHELLS = new Set<string>(["default", "powershell", "pwsh", "cmd", "gitbash", "wsl"]);

/**
 * The conversation a stored terminal holds. Nodes saved before the one session id kept Claude's under `claudeSessionId`
 * and Codex's under `codexSessionId`: each is read for its own agent only, since a terminal switched from one CLI to
 * another could keep the old one's id, which names no conversation of the new one.
 */
export function storedSessionId(r: Record<string, unknown>, agent: AgentId): string | undefined {
  const own = r.sessionId ?? (agent === "claude" ? r.claudeSessionId : agent === "codex" ? r.codexSessionId : undefined);
  return typeof own === "string" && own ? own : undefined;
}

/**
 * Reads a stored terminal payload, including those saved before agents and names
 * existed (`preset` instead of `agent`, no `name`). Null when it cannot be launched.
 */
/**
 * Asleep: its process dummyPlane stopped to free its memory, once finished (`stoppedFinished`) or idle
 * (`stoppedIdle`). Its screen and conversation are kept, and new work starts it again on its own conversation.
 */
export function isAsleep(payload: Pick<TerminalPayload, "stoppedFinished" | "stoppedIdle"> | undefined): boolean {
  return payload?.stoppedFinished === true || payload?.stoppedIdle === true;
}

export function readTerminalPayload(raw: unknown): TerminalPayload | null {
  if (typeof raw !== "object" || raw === null) return null;
  const r = raw as Record<string, unknown>;
  const agent = typeof r.agent === "string" ? r.agent : r.preset;
  if (typeof agent !== "string" || !(AGENT_IDS as readonly string[]).includes(agent) || typeof r.cwd !== "string") {
    return null;
  }
  const text = (value: unknown) => (typeof value === "string" ? value : "");
  const payload: TerminalPayload = {
    title: text(r.title),
    name: text(r.name),
    agent: agent as AgentId,
    cwd: r.cwd,
    shell: (typeof r.shell === "string" && SHELLS.has(r.shell) ? r.shell : "default") as ShellKind,
    command: text(r.command),
  };
  const sessionId = storedSessionId(r, payload.agent);
  if (sessionId) payload.sessionId = sessionId;
  const ollama = r.ollama as Record<string, unknown> | undefined;
  if (ollama && typeof ollama.model === "string" && (ollama.mode === "chat" || ollama.mode === "code")) {
    payload.ollama = { model: ollama.model, mode: ollama.mode };
  }
  // A payload saved with a report and its steps not settled (before they were) reads as finished.
  const lastReport = readTerminalReport(r.lastReport);
  const steps = readSteps(r.steps);
  if (steps) payload.steps = settledSteps(steps, lastReport?.status);
  if (r.role === STORED_FLEET_ROLE) payload.role = STORED_FLEET_ROLE;
  // A Manager without its Fleet is no Manager: it would run no mission.
  if (r.role === MANAGER_ROLE && typeof r.fleet === "string" && r.fleet) {
    payload.role = MANAGER_ROLE;
    payload.fleet = r.fleet;
  }
  if (r.remoteControl === true) payload.remoteControl = true;
  if (typeof r.model === "string" && r.model) payload.model = r.model;
  if (typeof r.router === "boolean") payload.router = r.router;
  const effort = readEffort(r.effort);
  if (effort) payload.effort = effort;
  if (typeof r.outputStyle === "string" && r.outputStyle.trim()) payload.outputStyle = r.outputStyle.trim();
  if (r.permission === "ask" || r.permission === "edits" || r.permission === "work") payload.permission = r.permission;
  if (r.linear === true) payload.linear = true;
  if (r.oneShot === true) payload.oneShot = true;
  if (typeof r.accountId === "string" && r.accountId) payload.accountId = r.accountId;
  if (typeof r.spawnedBy === "string" && r.spawnedBy) payload.spawnedBy = r.spawnedBy;
  if (typeof r.forStep === "string" && r.forStep) payload.forStep = r.forStep;
  // One card, as it was stored until 2026-12-17 (`forCard`), reads as a list of one.
  const forCards = (Array.isArray(r.forCards) ? r.forCards : [r.forCard]).flatMap(readCarriedCard);
  if (forCards.length > 0) payload.forCards = forCards;
  if (typeof r.task === "string" && r.task.trim()) payload.task = cutWhole(r.task, MAX_STORED_TASK);
  if (r.staleTitle === true) payload.staleTitle = true;
  if (typeof r.autoTitle === "string") payload.autoTitle = r.autoTitle;
  if (r.coordinator === true) payload.coordinator = true;
  if (r.coordinatorOff === true) payload.coordinatorOff = true;
  if (r.fromShell === true && payload.agent !== "shell") payload.fromShell = true;
  if (r.minimized === true) payload.minimized = true;
  if (r.inputOpen === true) payload.inputOpen = true;
  if (typeof r.expandedHeight === "number" && Number.isFinite(r.expandedHeight) && r.expandedHeight > 0) payload.expandedHeight = r.expandedHeight;
  if (typeof r.expandedWidth === "number" && Number.isFinite(r.expandedWidth) && r.expandedWidth > 0) payload.expandedWidth = r.expandedWidth;
  const askRoom = readAskRoom(r.askRoom);
  if (askRoom) payload.askRoom = askRoom;
  if (lastReport) payload.lastReport = lastReport;
  if (r.stoppedFinished === true) payload.stoppedFinished = true;
  if (r.stoppedIdle === true) payload.stoppedIdle = true;
  if (r.autonomous === true) payload.autonomous = true;
  if (r.decider === true) payload.decider = true;
  if (r.underChat === true) payload.underChat = true;
  const extensions = readExtensionChoice(r.extensions);
  if (extensions) payload.extensions = extensions;
  const extras = readSubagentExtras(r.extras);
  if (extras) payload.extras = extras;
  if (typeof r.presetId === "string" && r.presetId.trim()) payload.presetId = r.presetId.trim();
  const addDirs = Array.isArray(r.addDirs) ? r.addDirs.filter((dir): dir is string => typeof dir === "string" && dir.trim() !== "").map((dir) => dir.trim()) : [];
  if (addDirs.length > 0) payload.addDirs = addDirs;
  const presetMissing = readPresetMissing(r.presetMissing);
  if (presetMissing) payload.presetMissing = presetMissing;
  if (typeof r.wentWithout === "string" && r.wentWithout) {
    payload.wentWithout = r.wentWithout;
    if (r.withoutRefuses === true) payload.withoutRefuses = true;
    if (r.withoutFault === true) payload.withoutFault = true;
  }
  if (r.skillsUnsearched === true) payload.skillsUnsearched = true;
  const worksIn = r.worksIn as Record<string, unknown> | undefined;
  if (typeof worksIn?.folder === "string" && worksIn.folder) {
    payload.worksIn = { folder: worksIn.folder, ...(typeof worksIn.sessionId === "string" && worksIn.sessionId ? { sessionId: worksIn.sessionId } : {}) };
  }
  const launched = readLaunchSettings(r.launched);
  if (launched) payload.launched = launched;
  const engine = readEngineChat(r.engine);
  if (engine) payload.engine = engine;
  const aside = engine ? undefined : readEngineChat(r.chatAside);
  if (aside && payload.agent === "claude") {
    payload.chatAside = aside;
    // Whatever was stored: its Ask asks, and a flag is always written.
    payload.underChat = true;
  }
  return payload;
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function readGithubLink(raw: unknown): KanbanGithubLink | undefined {
  if (typeof raw !== "object" || raw === null) return undefined;
  const r = raw as Record<string, unknown>;
  if (typeof r.repo !== "string" || typeof r.number !== "number" || !Number.isInteger(r.number) || typeof r.url !== "string") return undefined;
  if (r.state !== "open" && r.state !== "closed") return undefined;
  return { repo: r.repo, number: r.number, url: r.url, state: r.state };
}

function readKanbanCard(id: string, raw: unknown): KanbanCard | null {
  if (typeof raw !== "object" || raw === null) return null;
  const r = raw as Record<string, unknown>;
  const card: KanbanCard = {
    id,
    title: typeof r.title === "string" ? r.title : "",
    notes: typeof r.notes === "string" ? r.notes : "",
    priority: (KANBAN_PRIORITIES as readonly unknown[]).includes(r.priority) ? (r.priority as KanbanPriority) : "none",
  };
  if (typeof r.due === "string" && ISO_DATE.test(r.due)) card.due = r.due;
  if (typeof r.role === "string" && r.role.trim()) card.role = r.role;
  if (typeof r.facts === "string" && r.facts.trim()) card.facts = r.facts;
  const github = readGithubLink(r.github);
  if (github) card.github = github;
  if (typeof r.agent === "string" && r.agent.trim()) {
    card.agent = r.agent;
    if (r.agentStatus === "blocked" || r.agentStatus === "failed" || r.agentStatus === "gone") card.agentStatus = r.agentStatus;
  }
  const held = r.held as Partial<HeldCard> | undefined;
  if (typeof held?.by === "string" && held.by && typeof held.at === "number" && Number.isFinite(held.at)) card.held = { by: held.by, at: held.at, ...(held.told === true ? { told: true } : {}) };
  return card;
}

/**
 * Reads a stored Kanban payload. Never fails: unreadable cards and columns are
 * dropped, a card listed twice keeps its first place, and a card no column
 * lists is dropped with it.
 */
export function readKanbanPayload(raw: unknown): KanbanPayload {
  const r = typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>) : {};
  const rawCards = typeof r.cards === "object" && r.cards !== null ? (r.cards as Record<string, unknown>) : {};
  const cards: Record<string, KanbanCard> = {};
  const columns: KanbanColumn[] = [];
  const placed = new Set<string>();
  const columnIds = new Set<string>();
  for (const column of Array.isArray(r.columns) ? r.columns : []) {
    if (typeof column !== "object" || column === null) continue;
    const c = column as Record<string, unknown>;
    if (typeof c.id !== "string" || !c.id || columnIds.has(c.id)) continue;
    columnIds.add(c.id);
    const cardIds: string[] = [];
    for (const cardId of Array.isArray(c.cardIds) ? c.cardIds : []) {
      if (typeof cardId !== "string" || placed.has(cardId)) continue;
      const card = readKanbanCard(cardId, rawCards[cardId]);
      if (!card) continue;
      placed.add(cardId);
      cards[cardId] = card;
      cardIds.push(cardId);
    }
    columns.push({ id: c.id, title: typeof c.title === "string" ? c.title : "", cardIds });
  }
  const payload: KanbanPayload = { columns, cards };
  if (typeof r.title === "string" && r.title.trim()) payload.title = r.title.trim();
  const github = readBoardLink(r.github);
  if (github) payload.github = github;
  const fleet = r.orchestrator as Record<string, unknown> | undefined; // The stored key, see `KanbanPayload.orchestrator`.
  if (fleet && typeof fleet.nodeId === "string" && fleet.nodeId && typeof fleet.columnId === "string") {
    payload.orchestrator = { nodeId: fleet.nodeId, columnId: fleet.columnId };
  }
  if (r.missionMade === true) payload.missionMade = true;
  return payload;
}

const REPO = /^[\w.-]+\/[\w.-]+$/;

function readBoardLink(raw: unknown): KanbanBoardLink | undefined {
  if (typeof raw !== "object" || raw === null) return undefined;
  const r = raw as Record<string, unknown>;
  if (typeof r.repo !== "string" || !REPO.test(r.repo)) return undefined;
  const link: KanbanBoardLink = { repo: r.repo };
  const project = r.project as Record<string, unknown> | undefined;
  if (project && typeof project.owner === "string" && project.owner && typeof project.number === "number" && Number.isInteger(project.number) && project.number > 0) {
    link.project = { owner: project.owner, number: project.number };
  }
  return link;
}
