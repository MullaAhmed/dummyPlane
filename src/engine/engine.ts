import { isWindows } from "@/lib/platform";
import { logInfo } from "@/app/log";
import { engineChatKit, engineGet, engineStart, engineSweepKits, engineTurnKit, engineWriteKit, type EngineInfo, type KitChoices, type KitFiles, type KitShape } from "@/ipc/engine";
import { typeBlockFor } from "@/mission/fleetGrants";
import { othersOnProxy, proxyLevels, proxyModelsRead } from "@/modelProxy/models";
import { fitEffort } from "@/agents/modelEfforts";
import { FETCHED_BY_MS, readEngineModels, switchOptions, type Switches } from "@/agents/engineModels";
import { canvasMessages } from "@/canvas/messages";
import { messages } from "@/i18n";
import type { EffortLevel } from "@/mission/router";
import { keepWentWithout } from "@/nodes/wentWithout";
import { nodesStore, sessionOf } from "@/store/nodes";
import { connectEngine } from "./client";
import { messageOf, type EngineConnection, type EngineStream } from "./connection";
import { engineGetting } from "./getting";
import { applyShellItem, emptyShell } from "./shell";
import { now } from "./timing";
import { Undecided } from "./undecided";
import { usageAccess } from "./usageRead";

/**
 * The one connection to the engine, for every chat of the app: the engine is started (or found running) once, its
 * settings written once per start. Forgotten when it fails or its socket closes, so the next chat that asks starts it
 * again: `engine_start` is idempotent, a running engine answers its info.
 */
let running: Promise<EngineConnection> | null = null;

/** The engine's projects by folder (`folderKey`), for the connection they were read on. */
const projects = new Map<string, Promise<string>>();

/** The Claude of the chats that have no kit of their own (`engineSettings`). */
export const DEFAULT_INSTANCE = "claudeAgent";

/**
 * The model the engine writes its own texts with: commit messages, pull requests, branch names, a chat's title when it
 * has none. The engine's default is a Codex model, on whatever Codex login this PC has: on Claude, they stay on the
 * person's Claude subscription.
 */
export const TEXT_MODEL = "claude-haiku-5-5";

/**
 * A chat's model as the engine takes it: on the Claude of its kit, with the effort it comes to there (`fitEffort`), and Fast
 * and Ultracode as chosen, where the model has them (`switches`: the chat itself will do).
 */
export const modelSelection = (model: string, instanceId: string = DEFAULT_INSTANCE, effort?: string, switches: Switches = {}) => {
  const held = effort ? fitEffort(model, effort) : undefined;
  const options = [...(held ? [{ id: "effort", value: held }] : []), ...switchOptions(model, switches)];
  return { instanceId, model, ...(options.length > 0 ? { options } : {}) };
};

/**
 * A model of the proxy's as the engine is told of it: another maker's with the levels it takes, without which the Chat
 * view's page offers no effort for it.
 */
function customModel(model: string) {
  const levels = proxyLevels(model);
  if (!levels?.length) return model;
  const usual = fitEffort(model, "high");
  const options = levels.map((level) => ({ id: level, label: messages(canvasMessages).selection.efforts[level as EffortLevel] ?? level, ...(level === usual ? { isDefault: true } : {}) }));
  return { slug: model, capabilities: { optionDescriptors: [{ id: "effort", label: messages(canvasMessages).selection.effort, type: "select", options }] } };
}

/** The engine started, connected and set up for dummyPlane's chats. */
export function ensureEngine(): Promise<EngineConnection> {
  if (running) return running;
  const attempt: Promise<EngineConnection> = start(() => {
    if (running !== attempt) return;
    running = null;
    projects.clear();
  });
  running = attempt;
  attempt.catch(() => {
    if (running === attempt) running = null;
  });
  return attempt;
}

/** Starts the engine, got first when this PC does not have this version of it yet. */
async function startOrGet(): Promise<EngineInfo> {
  try {
    return await engineStart();
  } catch (error) {
    if (!/^engine-absent:/.test(messageOf(error))) throw error;
  }
  engineGetting.setState({ now: { step: "download", share: 0 } });
  try {
    await engineGet((now) => engineGetting.setState({ now }));
  } finally {
    engineGetting.setState({ now: null });
  }
  return engineStart();
}

async function start(onLost: () => void): Promise<EngineConnection> {
  const began = now();
  const info = await startOrGet();
  const started = now();
  const connection = await connectEngine(info.url, info.token);
  connection.onClose(onLost);
  try {
    await inTime(connection.call("server.updateSettings", engineSettings(info)));
  } catch (error) {
    // Without its settings a chat would continue unasked after a restart and have none of dummyPlane's tools.
    connection.close();
    throw error;
  }
  // Not waited for: a chat works whatever it answers.
  void connection.call("server.updateSettings", CODEX_OFF).catch((error: unknown) => console.warn("the engine's codex instance not switched off", error));
  // Nor this: until it answers, a picker offers the app's own four models, with no Fast.
  void readEngineModels(connection);
  const again = setTimeout(() => void readEngineModels(connection), FETCHED_BY_MS);
  connection.onClose(() => clearTimeout(again));
  logInfo(`engine: started (or found running) in ${Math.round(started - began)} ms, connected and set up in ${Math.round(now() - started)} ms`);
  // Only the chats on a canvas now: each instance has the engine look at Claude once. The rest follow when opened.
  void registerInTurn(connection, canvasKits());
  // Nothing to sweep where no kit was ever written.
  if (info.kits.length > 0) void sweepKits(connection, info.kits).catch((error: unknown) => console.warn("unused kits not removed", error));
  return connection;
}

/**
 * The engine's Codex, off: no chat of dummyPlane runs on Codex yet, and at each of its starts the engine would start this
 * PC's Codex to look at it (2.9 to 8.6 s measured on 0.1.16, beside a chat's start). Kept by the engine from then on: its
 * next start looks at no Codex. Codex chats (the providers part) must switch it back on. An instance mutation, never a
 * `providerInstances` patch: a patch of it drops the instances of every chat's kit (tried on 0.1.16).
 */
export const CODEX_OFF = { patch: {}, providerInstanceMutation: { operation: "upsert", instanceId: "codex", instance: { driver: "codex", enabled: false } } };

/** How long the engine has to take its settings: a frozen one would leave the chats connecting for good. */
const SETTINGS_LIMIT = 20_000;

async function inTime<T>(answer: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("The engine did not answer in time")), SETTINGS_LIMIT);
  });
  return Promise.race([answer, late]).finally(() => clearTimeout(timer));
}

/** How each kit was registered, for each connection. */
const registered = new WeakMap<EngineConnection, Map<string, Registration>>();
/** The kits of this run's launches: one under way has no thread yet. */
const launching = new Set<string>();
let swept = false;

/**
 * A kit's launch arguments (`--plugin-dir`: the app's own add-on, then its project's skills, the folder there
 * whether or not it holds any;
 * `--mcp-config`: the servers chosen, read alone; `--setting-sources user`: something of the project's setup waits for the
 * user that cannot be left out alone, so none of its files is loaded but its `CLAUDE.md` and rules). They do not change
 * during a run: the engine would close every chat of the instance.
 */
export const kitArgs = ({ settings, prompt, plugins, mcp, aloneIn, guard }: KitFiles) =>
  [
    `--settings ${launchArg(settings)} --append-system-prompt-file ${launchArg(prompt)}`,
    // The app's own add-on first: it decides what code the others may bring.
    ...(guard ? [`--plugin-dir ${launchArg(guard)}`] : []),
    `--plugin-dir ${launchArg(plugins)}`,
    ...(mcp ? [`--mcp-config ${launchArg(mcp)} --strict-mcp-config`] : []),
    ...(aloneIn ? [`--setting-sources user --add-dir ${launchArg(aloneIn)}`] : []),
  ].join(" ");

/** How kit `instanceId` is registered: its launch arguments, and the Claude folder of another account than the default. */
interface Registration {
  launchArgs: string;
  home?: string;
  /**
   * The person's model proxy's models, for the engine's own picker (the Chat view's). As they were when the kit was first
   * registered: another list alone does not register it again, which would close its chats.
   */
  models?: ReturnType<typeof customModel>[];
}

const registrationOf = (kit: KitFiles): Registration => {
  const models = othersOnProxy().map(customModel);
  return { launchArgs: kitArgs(kit), ...(kit.home ? { home: kit.home } : {}), ...(models.length ? { models } : {}) };
};

const sameRegistration = (a: Registration | undefined, b: Registration) => a?.launchArgs === b.launchArgs && a.home === b.home;

const claudeInstance = (instanceId: string, { launchArgs, home, models }: Registration) => ({
  operation: "upsert",
  instanceId,
  // The engine runs the instance's Claude with `CLAUDE_CONFIG_DIR` there, and reads its sessions from there.
  instance: { driver: "claudeAgent", config: { launchArgs, ...(home ? { homePath: home } : {}), ...(models ? { customModels: models } : {}) }, ...usageAccess() },
});

/** How long a kit's first registration waits for the model proxy's list, while it is being read. */
const LIST_LIMIT = 3_000;

/** Each new instance has the engine start Claude once to look at it: one that did not change is left alone. */
async function registerKit(connection: EngineConnection, kit: KitFiles) {
  const known = registered.get(connection) ?? new Map<string, Registration>();
  registered.set(connection, known);
  await proxyModelsRead(LIST_LIMIT);
  const registration = registrationOf(kit);
  if (sameRegistration(known.get(kit.instanceId), registration)) return;
  await inTime(connection.call("server.updateSettings", { patch: {}, providerInstanceMutation: claudeInstance(kit.instanceId, registration) }));
  known.set(kit.instanceId, registration);
}

/** Kit `instanceId` loads none of its project's files but the `CLAUDE.md` and rules (`kitArgs`, `aloneIn`). */
export const loadsAlone = (connection: EngineConnection, instanceId: string): boolean => registered.get(connection)?.get(instanceId)?.launchArgs.includes("--setting-sources user") ?? false;

/** One at a time: each one has the engine change its settings and start Claude. */
async function registerInTurn(connection: EngineConnection, instances: readonly string[]) {
  for (const instance of instances) await ensureKit(connection, instance).catch((error: unknown) => console.warn("a chat's kit not registered", error));
}

/** The kits of the chats on the canvases now. */
const canvasKits = () => [...new Set(Object.values(nodesStore.getState().nodes).flatMap((record) => sessionOf(record)?.engine?.instance ?? []))];

/** Kits being written, by connection and id: two chats of one kit ask once. */
const writing = new Map<string, Promise<void>>();

/** Has the engine know kit `instanceId` before a turn starts on it: written again from its record, then registered. */
export function ensureKit(connection: EngineConnection, instanceId: string | undefined): Promise<void> {
  if (!instanceId?.startsWith("dp-") || registered.get(connection)?.has(instanceId)) return Promise.resolve();
  const under = writing.get(instanceId);
  if (under) return under;
  const written = engineWriteKit(instanceId)
    .then((kit) => registerKit(connection, kit))
    .finally(() => writing.delete(instanceId));
  writing.set(instanceId, written);
  return written;
}

/** Drops what was remembered of kit `instanceId`: the engine no longer has it, and it is registered again. */
export function forgetKit(connection: EngineConnection, instanceId: string | undefined) {
  if (instanceId) registered.get(connection)?.delete(instanceId);
}

/**
 * Has the engine know `gone` again, with the arguments of kit `like`, so that a chat can be moved off it. Answers what
 * takes it away again. Nothing to do for one the engine has.
 */
export async function standIn(connection: EngineConnection, gone: string, like: string): Promise<() => Promise<void>> {
  const registration = registered.get(connection)?.get(like);
  if (!gone.startsWith("dp-") || registration === undefined) return () => Promise.resolve();
  // The engine's own list, not this connection's: an instance it has may have chats at work, which a change would close.
  const held = await inTime(connection.call<{ providerInstances?: Record<string, unknown> }>("server.getSettings", {}));
  if (held.providerInstances?.[gone]) return () => Promise.resolve();
  await inTime(connection.call("server.updateSettings", { patch: {}, providerInstanceMutation: claudeInstance(gone, registration) }));
  return async () => {
    await inTime(connection.call("server.updateSettings", { patch: {}, providerInstanceMutation: { operation: "remove", instanceId: gone } }));
  };
}

/** The instance node `nodeId`'s chat is to be launched on: its kit, written and registered. */
export async function chatKit(connection: EngineConnection, nodeId: string, cwd: string, shape: KitShape = {}, choices: KitChoices = {}, asks = false): Promise<string> {
  // A typed fleet's Fleet and Manager read its type after their role, as their terminals do (`typeBlockFor`).
  const typing = shape.fleetType === undefined && (shape.role === "fleet" || shape.role === "manager") ? fleetTypeOf(nodeId) : undefined;
  const fleetType = shape.fleetType ?? (typing ? await typing : undefined);
  return takeKit(connection, nodeId, await engineChatKit(nodeId, cwd, fleetType ? { ...shape, fleetType } : shape, choices), asks);
}

/** The block of node `nodeId`'s fleet type, read now; undefined for a Generic fleet or none. */
function fleetTypeOf(nodeId: string): Promise<string | undefined> | undefined {
  const payload = sessionOf(nodesStore.getState().nodes[nodeId]);
  return payload ? typeBlockFor(nodeId, payload) : undefined;
}

/** The instance the next turn of node `nodeId`'s chat, on `instance` now, is to run on: for what its folder holds now. */
export const turnKit = async (connection: EngineConnection, nodeId: string, instance: string, cwd: string, asks = false): Promise<string> =>
  takeKit(connection, nodeId, await engineTurnKit(nodeId, instance, cwd), asks);

/** `asks`: the turn is the person's, who decides first on a check it would run without. Refused, then, with nothing done. */
async function takeKit(connection: EngineConnection, nodeId: string, kit: KitFiles, asks: boolean): Promise<string> {
  if (asks && kit.undecided?.length) throw new Undecided();
  launching.add(kit.instanceId);
  await registerKit(connection, kit);
  // Said in the chat's report.
  keepWentWithout(nodeId, { line: kit.without, refuses: kit.withoutRefuses, fault: kit.withoutFault, unsearched: kit.unsearched });
  return kit.instanceId;
}

type Thread = { modelSelection?: { instanceId?: unknown } };

/** Every thread of the engine, archived and snoozed ones included. */
async function threadsOf(connection: EngineConnection): Promise<Thread[]> {
  const open = new Promise<Thread[]>((resolve, reject) => {
    const stream: EngineStream = connection.stream("orchestration.subscribeShell", {}, (item) => {
      const shell = applyShellItem(emptyShell, item);
      // Anything but a snapshot holds no list: nothing is removed on the strength of it.
      if (shell.sequence < 0) return;
      resolve(Object.values(shell.records) as Thread[]);
      queueMicrotask(() => stream.cancel());
    });
    stream.done.then(() => reject(new Error("The engine sent no list")), reject);
  });
  const [now, archived] = await Promise.all([open, connection.call<{ threads: Thread[] }>("orchestration.getArchivedShellSnapshot", {})]);
  return [...now, ...archived.threads];
}

/**
 * Removes, once a run, the kits no thread is on: a chat in the list without a card must still take a message, so
 * nothing goes unless the whole list was read.
 */
async function sweepKits(connection: EngineConnection, kits: readonly string[]) {
  if (swept) return;
  swept = true;
  const threads = await threadsOf(connection);
  const settings = await connection.call<{ providerInstances?: Record<string, unknown> }>("server.getSettings", {});
  const used = new Set([...threads.flatMap(({ modelSelection }) => (typeof modelSelection?.instanceId === "string" ? [modelSelection.instanceId] : [])), ...launching]);
  const unused = Object.keys(settings.providerInstances ?? {}).filter((id) => id.startsWith("dp-") && !used.has(id));
  for (const instanceId of unused) await connection.call("server.updateSettings", { patch: {}, providerInstanceMutation: { operation: "remove", instanceId } });
  // A kit no thread is on goes with its files.
  if (kits.some((id) => !used.has(id))) await engineSweepKits([...used]);
}

/**
 * A command-line argument as the engine splits a provider's launch arguments (POSIX-like: quotes group, a backslash
 * escapes only before a space or a quote outside them). A Windows path keeps its backslashes unquoted; one with a space
 * is quoted, in single quotes, which escape nothing, unless it holds one.
 */
export function launchArg(value: string): string {
  if (value && !/[\s'"]/.test(value)) return value;
  if (!value.includes("'")) return `'${value}'`;
  return `"${value.replace(/["\\$`]/g, "\\$&")}"`;
}

/**
 * The engine's settings for dummyPlane: no chat continues by itself after an engine restart (dummyPlane restores its
 * own), chats can be put in groups (the engine keeps that off otherwise), no model is asked to guess the next message
 * after each turn (nothing shows it, and it uses the subscription), no agent has the engine's browser until the person
 * turns it on for a project (its tools ask nobody: seen to read a local page, send a file of this PC and read a
 * signed-in page), no agent reports to the engine's makers, and the engine removes no worktree by itself (the app's own
 * page does, at the person's click), and a chat begun past dummyPlane asks (the engine's own default is full access; ours
 * name their mode themselves), and the engine's own texts are written on Claude (`TEXT_MODEL`). dummyPlane's tools reach
 * every chat through the stdio bridge, and its chats start
 * with the settings file that lets those tools run unasked. The bridge's key is marked sensitive: the engine keeps it
 * out of what it shows.
 */
export function engineSettings(info: EngineInfo) {
  return {
    patch: {
      continueThreadsAfterServerUpdate: false,
      threadGroupsEnabled: true,
      promptSuggestionsEnabled: false,
      enableAgentBrowserAccess: false,
      agentFeedback: { mode: "off" },
      worktreeCleanup: { mode: "off" },
      defaultRuntimeMode: "approval-required",
      textGenerationModelSelection: modelSelection(TEXT_MODEL),
      mcpServers: {
        dummyplane: {
          enabled: true,
          transport: {
            type: "stdio",
            command: info.bridge.command,
            args: info.bridge.args,
            env: info.bridge.env.map(({ name, value }) => (name === "DUMMYPLANE_MCP_KEY" ? { name, value, sensitive: true } : { name, value })),
          },
        },
      },
    },
    providerInstanceMutation: claudeInstance(DEFAULT_INSTANCE, { launchArgs: `--settings ${launchArg(info.allowSettingsPath)} --append-system-prompt-file ${launchArg(info.defaultPromptPath)}` }),
  };
}

/** A folder as the engine and dummyPlane may each write it: slashes one way, no trailing one, and on Windows any case. */
export function folderKey(path: string, windows = isWindows()): string {
  const slashed = path.trim().replace(/\\/g, "/").replace(/\/+$/, "");
  return windows ? slashed.toLowerCase() : slashed;
}

export const sameFolder = (a: string, b: string, windows = isWindows()) => folderKey(a, windows) === folderKey(b, windows);

type Rec = Record<string, unknown>;
const rec = (value: unknown): Rec | undefined => (typeof value === "object" && value !== null ? (value as Rec) : undefined);

/** The engine's project id for a shell snapshot's project of `cwd`, if it has one. */
export function projectIn(snapshot: unknown, cwd: string, windows = isWindows()): string | undefined {
  const item = rec(snapshot);
  // The stream's snapshot item holds the shell in `snapshot`; a bare shell is read the same.
  const shell = rec(item?.snapshot) ?? item;
  const projects = Array.isArray(shell?.projects) ? shell.projects : [];
  for (const project of projects) {
    const p = rec(project);
    if (typeof p?.id === "string" && typeof p.workspaceRoot === "string" && sameFolder(p.workspaceRoot, cwd, windows)) return p.id;
  }
  return undefined;
}

/**
 * The engine's project for the folder `cwd`: the one it has (a second one for the same folder is refused), else a new
 * one. Asked once per folder per connection, however many chats open there at once.
 */
export function ensureProject(connection: EngineConnection, cwd: string): Promise<string> {
  const key = folderKey(cwd);
  const known = projects.get(key);
  if (known) return known;
  const found = findOrCreateProject(connection, cwd);
  projects.set(key, found);
  found.catch(() => {
    if (projects.get(key) === found) projects.delete(key);
  });
  return found;
}

async function findOrCreateProject(connection: EngineConnection, cwd: string): Promise<string> {
  const existing = projectIn(await firstShell(connection), cwd);
  if (existing) return existing;
  const projectId = crypto.randomUUID();
  const title = cwd.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || cwd;
  await connection.call("projects.mutate", { type: "project.create", commandId: crypto.randomUUID(), projectId, title, workspaceRoot: cwd });
  return projectId;
}

/** The first snapshot of the engine's shell (its projects and threads); the stream is let go once it came. */
export function firstShell(connection: EngineConnection): Promise<unknown> {
  return new Promise((resolve, reject) => {
    let settled = false;
    // A client may hand the first value before `stream` returns: it is let go as soon as it exists.
    let stream: EngineStream | undefined;
    stream = connection.stream("orchestration.subscribeShell", {}, (value) => {
      if (settled || rec(value)?.kind !== "snapshot") return;
      settled = true;
      stream?.cancel();
      resolve(value);
    });
    if (settled) stream.cancel();
    stream.done.then(
      () => {
        if (!settled) reject(new Error("The engine sent no list of its projects"));
      },
      (error: unknown) => {
        if (!settled) reject(error);
      },
    );
  });
}
