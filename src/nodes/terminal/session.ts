import { startsWithOwnId } from "@/agents/capabilities";
import { offerGeminiExtension } from "@/agents/geminiExtension";
import { presetApplies } from "@/agentPresets/fingerprint";
import { presetMissing } from "@/agentPresets/ipc";
import { launchPresetOf } from "@/agentPresets/launch";
import { loadedPresetsOfRepo } from "@/agentPresets/repo";
import type { PresetMissing } from "@/agentPresets/types";
import { AppError } from "@/ipc/invoke";
import { getScrollback, ptyAttach, ptyKill, ptyResize, ptySpawn, type SpawnSpec } from "@/ipc/pty";
import type { TerminalPayload } from "@/nodes/types";
import { nodesStore, sessionOf, updateSession } from "@/store/nodes";
import { isRunning, restartInTurn, statusOf, stillOpen, terminalStatusStore, waitForExit } from "@/store/terminalStatus";
import { accountsStore, loadAccounts } from "@/accounts/store";
import { markLaunch, markResumedLaunch } from "@/usage/usageStore";
import { readSubagentExtras } from "@/ipc/subagentExtras";
import { grantedFolders, typeBlockFor } from "@/mission/fleetGrants";
import { readModelsForLaunch } from "@/agents/modelEfforts";
import { amendLaunch, buildSpawnSpec, launchSettingsOf, sameLaunch, type LaunchMode } from "./launch";
import { applyShellAgent } from "./shellAgent";
import { isBooting } from "./boot";
import { accountsMessages } from "@/accounts/messages";
import { messages } from "@/i18n";
import { nodesMessages } from "@/nodes/messages";

/** The part of an xterm `Terminal` the session logic needs (lets tests use a fake). */
export interface TermSink {
  write(data: string | Uint8Array, callback?: () => void): void;
  readonly cols: number;
  readonly rows: number;
}

/** Per-terminal flag: true while replayed output is being written (see attachSession). */
export interface SessionState {
  replaying: boolean;
}

const setStatus = terminalStatusStore.getState().set;

/**
 * Keystrokes go to the process only while it runs and no old output is replayed. What the user types while it boots
 * never comes here: it waits for its prompt (./boot.ts), and xterm's answers to its queries go at once.
 */
export function acceptsInput(nodeId: string, state: SessionState): boolean {
  return !state.replaying && isRunning(nodeId);
}

/**
 * A terminal of a CLI that is started on an id (Claude, Gemini, Grok Build) from before conversation ids gets one, kept
 * in its node: the next "Reprendre" must name the conversation this launch starts.
 */
function withConversationId(nodeId: string, payload: TerminalPayload): TerminalPayload {
  if (!startsWithOwnId(payload.agent) || payload.sessionId) return payload;
  const sessionId = crypto.randomUUID();
  nodesStore.getState().update(nodeId, { sessionId });
  return { ...payload, sessionId };
}

/**
 * A new Claude conversation starts with the profile in use, unless it already has one; a resumed one keeps the
 * profile it started with, or its conversation would not be found.
 */
async function withAccount(nodeId: string, payload: TerminalPayload, mode: LaunchMode): Promise<TerminalPayload> {
  if (payload.agent !== "claude") return payload;
  await loadAccounts();
  // Its folder is unknown, not gone: the default account would spend for the wrong one.
  if (payload.accountId && accountsStore.getState().unread) throw new Error(messages(accountsMessages).notRead);
  const active = accountsStore.getState().active;
  if (mode !== "new" || payload.accountId || !active) return payload;
  nodesStore.getState().update(nodeId, { accountId: active });
  return { ...payload, accountId: active };
}

/**
 * Keeps with the node the launch settings its new process starts with (`launched`): from now on, a setting
 * changed while it runs offers a restart, a webview reload included. Written only when they differ: most
 * launches start with what the last one did.
 */
function noteLaunched(nodeId: string, payload: TerminalPayload) {
  const launched = launchSettingsOf(payload);
  const stored = sessionOf(nodesStore.getState().nodes[nodeId])?.launched;
  // Its preset's key, once read, replaces one noted before its presets were (`<id>:?`): an edit must then show.
  if (!stored || !sameLaunch(stored, launched) || stored.preset !== launched.preset) updateSession(nodeId, { launched });
}

/** The same missing items, in the same order. */
const sameMissing = (a: readonly PresetMissing[] | undefined, b: readonly PresetMissing[] | undefined) => JSON.stringify(a ?? []) === JSON.stringify(b ?? []);

/**
 * What its preset names and this launch goes without, kept with the node (`presetMissing`) for its "N missing": the
 * launch's own reckoning, read from its folder beside the spawn. A preset deleted since is said alone; a terminal
 * without a preset has nothing missing. Written only when it changed, like `noteLaunched`.
 */
function notePresetMissing(nodeId: string, payload: TerminalPayload, spec: SpawnSpec, deleted: true | undefined) {
  const keep = (missing: PresetMissing[] | undefined) => {
    const stored = sessionOf(nodesStore.getState().nodes[nodeId])?.presetMissing;
    const next = missing?.length ? missing : undefined;
    if (!sameMissing(stored, next)) updateSession(nodeId, { presetMissing: next });
  };
  if (deleted && payload.presetId) return keep([{ kind: "preset", name: payload.presetId, reason: "presetDeleted" }]);
  const launch = spec.claude?.preset;
  if (!launch) return keep(undefined);
  presetMissing(spec.cwd, spec.claude?.configDir, launch).then(keep, (error: unknown) => console.warn("preset's missing items not read", error));
}

export async function startSession(nodeId: string, term: TermSink, payload: TerminalPayload, mode: LaunchMode) {
  // Backstop: a chat's process is the engine's, so no spawn for one, whoever asks.
  if (payload.engine) return;
  // Closed while it starts (its close, its workspace's or project's deletion): the kill that came with it found no
  // process yet, and the one spawned must not run on for a node gone from the canvas.
  const open = stillOpen(nodeId);
  // "running" is set before spawning: ConPTY's cursor query arrives before the
  // spawn command returns, and xterm's answer must be let through. A start that boots says so (./boot.ts).
  setStatus(nodeId, isBooting(nodeId) ? { state: "running", booting: true } : { state: "running" });
  // Noted with the status, before anything is awaited: a restart never shows the old process's settings as this one's.
  noteLaunched(nodeId, payload);
  // Launched by dummyPlane as the agent it is: no shell stands in front of it any more.
  if (sessionOf(nodesStore.getState().nodes[nodeId])?.fromShell) updateSession(nodeId, { fromShell: undefined });
  try {
    // A person's Gemini: asked once whether to give it dummyPlane's tools, before it opens with or without them.
    await offerGeminiExtension(payload);
    // Its CLI's models, read where its effort depends on them: the level goes on only while the panel's row would show it.
    await readModelsForLaunch(payload);
    const started = withConversationId(nodeId, await withAccount(nodeId, payload, mode));
    // Its agent preset, read from its project now: the preset as it stands is what this process starts with.
    const { preset, deleted } = presetApplies(started) ? await launchPresetOf(nodeId, started) : {};
    // The account a new conversation was given meanwhile, and the preset read.
    noteLaunched(nodeId, started);
    const spec = buildSpawnSpec(started, mode, preset);
    // A repo whose presets the app holds: its session's prompt says a preset is the shortcut for spawn_agent. Nothing is read
    // for it (a launch asks nothing of the presets of a terminal without one): a repo not loaded yet this run is told in the
    // tool's description instead, which is read from the database.
    if (loadedPresetsOfRepo(nodeId)) amendLaunch(spec, { presetsHint: true });
    // A typed fleet's Fleet and Manager read its type after their role, rebuilt at each launch; Generic's prompt is as it was.
    const typing = typeBlockFor(nodeId, started);
    const block = typing ? await typing : undefined;
    if (block) amendLaunch(spec, { fleetType: block });
    // A typed mission's scratch folder, for its Claude sessions (`--add-dir`).
    amendLaunch(spec, { addDirs: grantedFolders(nodeId, started) });
    notePresetMissing(nodeId, started, spec, deleted);
    // A resumed conversation brings its earlier spending: the usage counts this launch's only.
    if (payload.agent === "claude" && mode !== "new") markResumedLaunch(nodeId);
    // What the previous run reported (its model, its tokens) no longer stands.
    if (payload.agent === "claude") markLaunch(nodeId);
    if (!open()) return;
    const { cols, rows } = term;
    await ptySpawn(nodeId, spec, cols, rows, (bytes) => term.write(bytes));
    if (!open()) await ptyKill(nodeId);
    // Laid out again while it was being spawned (shown, expanded, its foot come): that resize found no process to resize.
    else if (term.cols !== cols || term.rows !== rows) await ptyResize(nodeId, term.cols, term.rows).catch(() => undefined);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const kind = error instanceof AppError ? error.kind : undefined;
    // Refused for want of its pick (only a sub-agent's launch carries one): no fleet without its tools, and no retry
    // of the fleet's own, its card offers to start it again.
    const refused = kind === "toolsUnavailable" && readSubagentExtras(payload.extras) ? "pickRefused" : kind;
    setStatus(nodeId, refused ? { state: "error", message, kind: refused } : { state: "error", message });
    // A refused fleet says why over its terminal; a refused Manager, a plain terminal, in it.
    if (kind !== "toolsUnavailable" || nodesStore.getState().nodes[nodeId]?.kind === "terminal") term.write(`\r\n\x1b[31m${message}\x1b[0m\r\n`);
  }
}

/**
 * Reconnects to a process that kept running while the webview reloaded. Rust
 * always sends the replay first; it contains past terminal queries (cursor
 * position, device attributes…) that xterm would answer into the live process,
 * so input is ignored until the replay has been written.
 */
export async function attachSession(nodeId: string, term: TermSink, state: SessionState): Promise<boolean> {
  state.replaying = true;
  setStatus(nodeId, { state: "running" });
  let first = true;
  const attached = await ptyAttach(nodeId, (bytes) => {
    if (!first) return term.write(bytes);
    first = false;
    term.write(bytes, () => {
      state.replaying = false;
    });
  });
  if (!attached) {
    state.replaying = false;
    setStatus(nodeId, { state: "stopped" });
  } else {
    void applyShellAgent(nodeId);
  }
  return attached;
}

/**
 * Shows the last saved output of a stopped terminal. Like a
 * replay, it holds the input back until written: a long screen may still be
 * parsing when the terminal is relaunched, and xterm's answers to its old
 * queries must not reach the new process.
 */
export async function restoreSession(nodeId: string, term: TermSink, state?: SessionState) {
  // A process that exited before its terminal was first shown keeps its exit, its code with it: it was not restored stopped.
  if (statusOf(nodeId).state !== "exited") setStatus(nodeId, { state: "stopped" });
  const bytes = await getScrollback(nodeId);
  if (bytes.length === 0) return;
  if (state) state.replaying = true;
  term.write(bytes, () => {
    if (state) state.replaying = false;
  });
}

/** Re-attaches to a live process; when it is gone, the terminal shows its saved screen instead. */
export async function reattachSession(nodeId: string, term: TermSink, state: SessionState) {
  if (!(await attachSession(nodeId, term, state))) await restoreSession(nodeId, term, state);
}

/**
 * Stops the process if it runs, waits for its exit, then starts it again.
 * `beforeStart` runs in between: what follows is the new session's. Every
 * restart comes here (its menu, its resume card, a keystroke, "Resume all", a
 * mission's relaunch): from the call until the new process is spawned, the
 * terminal is restarting (`isRestarting`), so that the old process's exit does
 * not end its work for whoever counts it (a mission's Max agents). One asked
 * while another is under way waits for it (`restartInTurn`): two never race
 * one spawn, and each runs with its own settings (a folder moved meanwhile).
 */
export function relaunchSession(
  nodeId: string,
  term: TermSink,
  payload: TerminalPayload,
  mode: LaunchMode,
  beforeStart?: () => void | Promise<void>,
): Promise<void> {
  // Marked before anything is awaited: the caller's next line already sees it.
  return restartInTurn(nodeId, async (current) => {
    // Closed while it waited its turn, or while its old process went: the closing stands, nothing starts.
    if (!current()) return;
    if (isRunning(nodeId)) {
      await ptyKill(nodeId);
      await waitForExit(nodeId);
    }
    await beforeStart?.();
    if (!current()) return;
    term.write(`\r\n\x1b[2m${messages(nodesMessages).session.restartMarker}\x1b[0m\r\n`);
    await startSession(nodeId, term, payload, mode);
  });
}
