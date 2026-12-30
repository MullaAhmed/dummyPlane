/**
 * The app's side of the Chat view's gate (src-tauri/src/chat_client/gate.rs). The proxy between the client and the
 * engine refuses on its own whatever is never allowed (full access, a chat off a kit of dummyPlane's, what the engine
 * alone makes); what only the app can judge comes here as a `chat-client-gate` event, and is answered with
 * `chat_client_gate_answer`:
 * - a launch from the client's sidebar starts the chat the canvas would (`./launchChat.ts` startedChat): the question on the
 *   project's setup first, then a card on its project's canvas with the Default preset, the person's account, model and
 *   effort, what was picked in the page over them, the kit all that makes, and the agent's name. Its mode is the one picked,
 *   no looser than a chat starts in (`./startMode.ts`: auto, or its project's Default preset; one a paired browser starts asks
 *   first). One started in a group of the list, which the page says over the bridge, stands in that group's frame
 *   (`@/chat/groupStarts`);
 * - a send goes on once its chat's kit is ready (the same question first);
 * - a mode picked is capped at the chat's ceiling; a model picked stays on the chat's kit;
 * - an imported thread opens through the gate of "Continue as chat", never as it came (full access, no guard), and a
 *   copy of a chat's own session never; one a terminal on the canvas writes is read only (`./terminalView.ts`);
 * - the browser answers only where the project's switch is on;
 * - a project, a file written, an editor opened only at a folder of dummyPlane's own (`./clientRoots.ts`);
 * - an imported thread with no card is read by nothing, and a launch never goes on from a thread that is;
 * - a chat in terminal view (`./chatAside.ts`) is read only: no send, mode, model, rewind, unarchive, launch, delete.
 * Whatever is answered is checked again by the proxy.
 *
 * A page lists the chats of every project, whichever the window shows: each ask is judged by its own chat's project, its
 * folder and its card's mode. The card is read first, wherever it stands (`./cardsAnywhere.ts`): one not found would pass
 * for a chat that has none.
 */
import { listen } from "@/host";
import { call } from "@/ipc/invoke";
import { messages } from "@/i18n";
import { groupStartOf, type GroupStart } from "@/chat/groupStarts";
import { takeOff } from "@/agents/closeAnywhere";
import { runsAs, SWITCH_NAMES, toldAs, windowInName } from "@/agents/engineModels";
import { personMayStart } from "@/agents/personStart";
import { claudeLists } from "@/modelProxy/models";
import { nodeNameOf, nodesStore, terminalOf } from "@/store/nodes";
import { agentBrowserAllowed } from "./browser/access";
import { backendStore, refreshBackend } from "./browser/backend";
import { openInNative } from "./browser/nativeRoutes";
import { canvasFor, readCardsOf, readEveryProject, readTerminalOf } from "./cardsAnywhere";
import { projectOfWorkspace } from "@/agentPresets/launch";
import { ceilingOf, nextChatModeOf, stricter } from "./chatMode";
import { followArchive } from "./archivedCards";
import { capped, modeAsked } from "./clientGateModes";
import { expectThread } from "./comingThreads";

export { capped, modeAsked };
import { instanceOf, openChat, ready, turnReady } from "./chatSession";
import { chatOfThread } from "./continueAsChat";
import { openConversation } from "./conversations";
import { modelSelection } from "./engine";
import { isImported } from "./imports";
import { startCeiling, startOf } from "./startMode";
import { selectionOfThread } from "./threadSelection";
import type { Picked } from "./launchChat";
import { cardKit } from "./together/cardKit";
import { refusalIn } from "./together/choices";
import { engineMessages } from "./messages";
import { placeChatOf } from "./placeChat";
import type { Raw } from "./reducer";
import { shellStore } from "./roster";
import { connected } from "./sessions";
import { sessionOfImport, terminalOfImport } from "./terminalImports";
import { Undecided, personSendsOn } from "./undecided";
import { noteTold, withOwedNote } from "./unheardCalls";
import { isKnownFolder } from "./clientRoots";
import { worktreeRoot } from "./worktreeRoot";
import { forgetWorktreeWords, worktreeWords } from "@/chat/client/worktreeWords";
import { asideNodeOf, refusedAside } from "./chatAside";
import { respondable } from "./clientGateRequests";
import { isNo } from "./requests";

/** What the proxy asks (`gate::Ask`, with the request's payload). */
export interface GateAsk {
  id: number;
  tag: string;
  command: string | null;
  threadId: string | null;
  about: "launch" | "send" | "mode" | "model" | "rename" | "unarchive" | "open-import" | "imported" | "browser" | "root" | "rewind" | "delete" | "aside";
  /** For `root`: the folder or file, as the disk resolves it. */
  path?: string | null;
  payload: Raw;
  /** From a browser of the person's (true) or the window's own page (false). */
  paired?: boolean;
}

export type GateAnswer = { kind: "pass" } | { kind: "payload"; payload: Raw } | { kind: "refuse"; words: string };

const pass: GateAnswer = { kind: "pass" };
const refuse = (words: string): GateAnswer => ({ kind: "refuse", words });
const words = () => messages(engineMessages).clientGate;

const text = (value: unknown) => (typeof value === "string" && value ? value : undefined);
/** The card of the chat on `threadId`, opened so its kit can be read. */
async function liveCard(threadId: string): Promise<string | undefined> {
  const nodeId = chatOfThread(threadId);
  if (!nodeId) return undefined;
  const payload = terminalOf(nodesStore.getState().nodes[nodeId]);
  if (payload && !ready(nodeId)) openChat(nodeId, payload);
  for (let waited = 0; !ready(nodeId) && waited < 10_000; waited += 200) await new Promise((resolve) => setTimeout(resolve, 200));
  return ready(nodeId) ? nodeId : undefined;
}

/** A thread the client's sidebar starts, in the group it was started in, if any. */
async function launch(ask: GateAsk): Promise<GateAnswer> {
  // A launch may leave its thread's id to the engine: it is given one here, which its card is placed on.
  const threadId = text(ask.payload.threadId) ?? crypto.randomUUID();
  const start = await groupStartOf(threadId);
  const came = expectThread(threadId);
  let launched = false;
  try {
    const answer = await launchAt(ask, threadId, start);
    launched = answer.kind === "payload";
    return answer;
  } finally {
    came(launched);
    start?.end(launched);
  }
}

/** The proxy waits 45 s for an answer (chat_client/mod.rs ANSWER_TIMEOUT): nothing is started on one it no longer hears. */
const HEARD_WITHIN_MS = 40_000;

/** The page's mark on the model of a chat nobody chose one for (t3/newModel.ts): what it shows is what the app told it. */
const AS_STARTED = "dp-start";

/** The model, the effort, Fast, Ultracode and the context window the person picked in the page. A chat runs on a Claude kit: another provider's model, unless the person's proxy has it, is no pick. */
async function pickedIn(payload: Raw, projectId: string | null, cwd: string): Promise<Picked> {
  const { model, effort, ...switches } = selectionOfThread(payload);
  const { options } = (payload.modelSelection ?? {}) as { options?: unknown };
  if (!model || (Array.isArray(options) && options.some((one) => (one as Raw | null)?.id === AS_STARTED))) return {};
  if (!(claudeLists(model) ?? model.startsWith("claude"))) return {};
  // The page shows "opus" as the model it stands for: picking a level alone does not change it. A name whose
  // window stays in it takes none of the switches (`toldAs`): one picked is for the model the page showed.
  const starts = (await startOf(projectId, cwd)).model;
  const same = runsAs(starts) === model && !(windowInName(toldAs(starts).model) && SWITCH_NAMES.some((name) => switches[name] !== undefined));
  return { ...(same ? {} : { model }), ...(effort ? { effort } : {}), ...switches };
}

/** The question first, then its card, its kit, its mode and its name. */
async function launchAt(ask: GateAsk, threadId: string, start: GroupStart | null): Promise<GateAnswer> {
  const { payload } = ask;
  // A thread that is goes on from its own card, in its own mode (an import came in full access): only a new one here.
  if (isImported(threadId) || chatOfThread(threadId) || shellStore.getState().shell.records[threadId]) return refuse(words().reuse);
  const projectId = text(payload.projectId);
  const project = projectId ? shellStore.getState().shell.projects[projectId] : undefined;
  const strategy = (payload.workspaceStrategy as Raw | undefined) ?? {};
  const cwd = text(strategy.worktreePath) ?? text(payload.worktreePath) ?? text(project?.workspaceRoot);
  if (!cwd) return refuse(words().noFolder);
  // A worktree that is: one of dummyPlane's own (the gate refuses one the engine would make), or, before any card holds
  // it, one git lists for the project's repository (`./worktreeRoot.ts`).
  const unheld = Boolean(text(strategy.worktreePath)) && !isKnownFolder(cwd);
  const repository = unheld ? await worktreeRoot(cwd, text(project?.workspaceRoot) ?? undefined) : null;
  if (unheld && !repository) return refuse(words().outside);
  // The canvas of the project that folder is of, whose question and rules are asked: never the one that is on screen by chance.
  const at = await canvasFor(repository ?? cwd);
  if (!at) return refuse(words().outside);
  // Started in a group: in its frame, on whichever canvas holds it; in none when the group has no frame, or is gone.
  const { workspaceId, center } = start?.frame ?? at;
  // Only what the window's page is known to have sent goes past asking first: a browser's, or one nothing is said of, does not.
  // In a group on another project's canvas, that project's rule holds as well.
  const rules = await Promise.all([...new Set([at.workspaceId, workspaceId].map(projectOfWorkspace))].map(startCeiling));
  const most = ask.paired === false ? rules.reduce((held, rule) => stricter(held, rule)) : "asks";
  const mode = stricter(modeAsked(payload), most);
  const picked = await pickedIn(payload, projectOfWorkspace(workspaceId), cwd);
  const began = Date.now();
  if (!(await personMayStart(workspaceId, ["claude"], cwd)) || Date.now() - began > HEARD_WITHIN_MS) return refuse(words().held);
  // A worktree chat asked from the view's window is titled by the words typed there, as one from the canvas.
  const title = worktreeWords(cwd);
  const nodeId = await placeChatOf(workspaceId, center, { cwd, ...(title && { title }), ...(start && { groupId: start.frame?.id ?? null }), starts: { ...picked, threadId, mode } });
  if (!nodeId) return refuse(words().noCard);
  const kit = await kitOfStart(nodeId);
  const engine = terminalOf(nodesStore.getState().nodes[nodeId])?.engine;
  if ("why" in kit || !engine) {
    // Its words are still in the page's field: no card stays of a chat that did not start, and sending again starts one.
    takeOff(workspaceId, [nodeId], { undoable: false });
    return refuse("why" in kit ? kit.why : words().noCard);
  }
  if (title) forgetWorktreeWords(cwd);
  const name = nodeNameOf(nodesStore.getState().nodes[nodeId]);
  // A stricter one picked on its card meanwhile (the Library's question can wait long) holds as well.
  const ceiling = stricter(mode, nextChatModeOf(nodeId) ?? mode);
  const out = capped({ ...payload, threadId, modelSelection: modelSelection(engine.model, kit.instance, engine.effort, engine), ...(name ? { title: name } : {}) }, ceiling);
  nodesStore.getState().update(nodeId, { engine: { ...engine, instance: kit.instance, mode: modeAsked(out) } });
  return { kind: "payload", payload: out };
}

/** The kit of the card just placed, or why it has none. */
async function kitOfStart(nodeId: string): Promise<{ instance: string } | { why: string }> {
  try {
    const connection = await connected();
    try {
      return { instance: await cardKit(connection, nodeId, true) };
    } catch (error) {
      if (!(error instanceof Undecided)) throw error;
    }
    // The Library's question, for a check nobody decided on since the start's own: answered in time, the launch goes on
    // with the kit as it is then.
    return (await personSendsOn(nodeId)) ? { instance: await cardKit(connection, nodeId) } : { why: words().held };
  } catch (error) {
    console.warn("a new chat of the Chat view's has no kit", error);
    const refusal = refusalIn(error);
    return { why: refusal ? words().cannotStart(refusal.text) : words().noKit };
  }
}

/** `payload` on what its card says: a pick made a moment ago, in either view, is what the message runs on, whatever the page had drawn. */
function onCardsModel(payload: Raw, nodeId: string): Raw {
  const engine = terminalOf(nodesStore.getState().nodes[nodeId])?.engine;
  const instance = instanceOf(nodeId);
  return payload.modelSelection && engine && instance ? { ...payload, modelSelection: modelSelection(engine.model, instance, engine.effort, engine) } : payload;
}

/** A message from the client's composer: on its chat's kit, once the person answered what holds it. */
async function send(ask: GateAsk): Promise<GateAnswer> {
  const threadId = ask.threadId ?? "";
  if (terminalOfImport(threadId)) return refuse(words().inTerminal);
  if (isImported(threadId) && !chatOfThread(threadId)) return refuse(words().importFirst);
  const nodeId = await liveCard(threadId);
  if (!nodeId) return refuse(words().noCard);
  if (!(await turnReady(nodeId))) return refuse(words().held);
  // A turn dummyPlane stopped: the first message after it says so, as one from the card does. Sent on without it, the note
  // would wait and come before a later one, about a turn nobody stopped.
  const payload = onCardsModel(ask.payload, nodeId);
  const written = payload.type === "message.dispatch" ? text(payload.text) : undefined;
  if (written === undefined) return payload === ask.payload ? pass : { kind: "payload", payload };
  const said = withOwedNote(nodeId, written);
  noteTold(nodeId, written);
  return said === written && payload === ask.payload ? pass : { kind: "payload", payload: { ...payload, text: said } };
}

function mode(ask: GateAsk): GateAnswer {
  if (terminalOfImport(ask.threadId ?? "")) return refuse(words().inTerminal);
  const nodeId = chatOfThread(ask.threadId ?? "");
  if (!nodeId) return refuse(words().noCard);
  return { kind: "payload", payload: capped(ask.payload, ceilingOf(nodeId)) };
}

/** A chat that only plans is not taken out of it by a message's own settings: its mode is picked (`@/chat/client/modes`). */
function plan(ask: GateAsk): GateAnswer {
  const nodeId = chatOfThread(ask.threadId ?? "");
  return nodeId && ask.payload.interactionMode !== "plan" && ceilingOf(nodeId) === "plan" ? refuse(words().planOnly) : pass;
}

/** A model picked in the client: the same model, on the chat's own kit. */
function model(ask: GateAsk): GateAnswer {
  if (terminalOfImport(ask.threadId ?? "")) return refuse(words().inTerminal);
  const nodeId = chatOfThread(ask.threadId ?? "");
  const instance = nodeId ? instanceOf(nodeId) : undefined;
  if (!instance) return refuse(words().noCard);
  const selection = (ask.payload.modelSelection as Raw | undefined) ?? {};
  return { kind: "payload", payload: { ...ask.payload, modelSelection: { ...selection, instanceId: instance, provider: undefined } } };
}

/** An imported thread: through "Continue as chat"'s gate; a copy of a chat's own session never opens. */
async function imported(ask: GateAsk): Promise<GateAnswer> {
  const threadId = ask.threadId ?? "";
  // A chat's thread, or one a terminal writes (read only: its sends, modes and models are refused), is seen as it is.
  if (chatOfThread(threadId) || asideNodeOf(threadId) || terminalOfImport(threadId)) return pass;
  const session = threadId.split(":").slice(2).join(":");
  if (!session) return refuse(words().importFirst);
  const { records, archived, projects } = shellStore.getState().shell;
  const record = records[threadId] ?? archived[threadId];
  const cwd = text(record?.worktreePath) ?? text(projects[text(record?.projectId) ?? ""]?.workspaceRoot);
  const at = cwd ? await canvasFor(cwd) : null;
  if (!at) return refuse(words().outside);
  const opened = await openConversation({ session }, at);
  if (!opened.ok) return refuse(opened.why);
  // A chat's own session opens as that chat: this copy stays shut.
  return terminalOf(nodesStore.getState().nodes[opened.nodeId])?.engine?.threadId === threadId ? pass : refuse(words().chatsOwn);
}

async function browser(ask: GateAsk): Promise<GateAnswer> {
  const connection = await connected();
  const settings = await connection.call("server.getSettings", {});
  const threadId = text(ask.payload.threadId);
  const record = threadId ? shellStore.getState().shell.records[threadId] : undefined;
  const projectId = text(ask.payload.projectId) ?? text(record?.projectId);
  if (!projectId || !agentBrowserAllowed(settings, projectId)) return refuse(words().browserOff);
  // The built-in browser on: no engine tab opens behind it. What the page wished to open opens in the chat's own tab.
  // Not read yet: read first, so a tab never opens in the moment before the answer.
  if ((backendStore.getState().native ?? (await refreshBackend().catch(() => false))) === true) {
    if (ask.tag !== "preview.open" || !threadId) return refuse(words().browserNativeOnly);
    const opened = await openInNative(threadId, ask.payload.url).catch((error: unknown) => {
      console.warn("the page's tab was not opened in the built-in browser", error);
      return false;
    });
    return refuse(opened ? words().browserNative : words().browserNativeOnly);
  }
  return pass;
}

const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

/**
 * An answer from the client's approval bar: to an ordinary approval or a question, read fresh from the engine; never a
 * Yes to dummyPlane's guard's question, to one whose words are not here yet, nor to one that does not wait
 * (`./clientGateRequests.ts`). A No goes at once.
 */
async function respond(ask: GateAsk): Promise<GateAnswer> {
  const { decision } = ask.payload;
  if (isNo(decision)) return pass;
  const threadId = ask.threadId ?? "";
  const requestId = text(ask.payload.requestId);
  if (!threadId || !requestId) return refuse(words().inDummyPlane);
  const connection = await connected();
  const answered = (await connection.call("orchestration.getThreadProjection", { threadId, fields: ["runtimeRequests", "turnItems"] })) as Raw;
  const held = (answered.projection as Raw | undefined) ?? answered;
  const found = respondable({ threadId, runtimeRequests: list(held.runtimeRequests), turnItems: list(held.turnItems) }, requestId, decision);
  if (found === "ok") return pass;
  return refuse(found === "wordless" ? words().wordless : words().inDummyPlane);
}

/** One name: a chat renamed in the client is its card renamed, which renames its thread (`@/chat/chatNames`). */
function rename(ask: GateAsk): GateAnswer {
  const nodeId = chatOfThread(ask.threadId ?? "");
  const title = text(ask.payload.title)?.trim();
  if (nodeId && title) nodesStore.getState().update(nodeId, { name: title });
  return pass;
}

/** Reads the card of the chat `ask` is about, and the terminal that writes an import's session, of whatever project. */
async function readCard(ask: GateAsk) {
  const threadId = ask.threadId ?? text(ask.payload.threadId);
  if (!threadId || chatOfThread(threadId)) return;
  await readCardsOf([threadId]);
  const session = sessionOfImport(threadId);
  if (session) await readTerminalOf(session);
}

/** The card of a chat the page archives, or takes out, goes and comes back with it, as from the app's own list. */
function follow({ threadId }: GateAsk, archived: boolean) {
  if (threadId) followArchive(threadId, archived).catch((error: unknown) => console.warn("an archived chat's card could not follow it", error));
}

/** What the gate answers `ask`. */
export async function judge(ask: GateAsk): Promise<GateAnswer> {
  // A project that cannot be read refuses it: whether the chat has a card, and what it may do, is not known then.
  await readCard(ask);
  // A chat in terminal view: its agent writes the conversation from a terminal; the client only reads it.
  if (refusedAside(ask.about, ask.threadId ?? text(ask.payload.threadId) ?? "")) {
    return refuse(messages(engineMessages).terminal.why.inTerminal);
  }
  switch (ask.about) {
    case "launch":
      return launch(ask);
    case "send":
      return send(ask);
    case "mode":
      return mode(ask);
    case "model":
      return model(ask);
    case "rename":
      return rename(ask);
    case "unarchive":
      if (isImported(ask.threadId ?? "")) return imported(ask);
      follow(ask, false);
      return pass;
    case "open-import":
      return imported(ask);
    // A chat's thread is closed from its card; another the person deletes.
    case "delete":
      return chatOfThread(ask.threadId ?? "") ? refuse(words().deleteBound) : pass;
    case "rewind":
      return pass;
    // The guard's question is answered in dummyPlane's own window alone (N6).
    case "aside":
      if (ask.command === "runtime-request.respond") return respond(ask);
      if (ask.command === "thread.archive") follow(ask, true);
      return "interactionMode" in ask.payload ? plan(ask) : pass;
    // A held import is read only once it has a card.
    case "imported":
      return chatOfThread(ask.threadId ?? "") || asideNodeOf(ask.threadId ?? "") ? pass : refuse(words().importFirst);
    case "root":
      return ask.path && isKnownFolder(ask.path) ? pass : refuse(words().outside);
    case "browser":
      return browser(ask);
    default:
      return refuse(words().unknown);
  }
}

let listening: Promise<() => void> | undefined;

/** Answers the proxy's questions while the Chat view's client is on. Once: later calls share the first. */
export function answerClientGate(): Promise<() => void> {
  // Read ahead, so that the first ask about a chat of a project not opened yet does not wait for it.
  readEveryProject().catch((error: unknown) => console.warn("a project could not be read", error));
  listening ??= listen<GateAsk>("chat-client-gate", ({ payload: ask }) => {
    void judge(ask)
      .catch((error: unknown): GateAnswer => {
        console.warn("the chat view's gate could not judge", ask.tag, error);
        return refuse(words().unknown);
      })
      .then((answer) => call<void>("chat_client_gate_answer", { id: ask.id, answer }));
  });
  return listening;
}
