import { createStore, useStore } from "zustand";
import { isAgentCli } from "@/agents/capabilities";
import { AGENTS } from "@/agents/catalog";
import type { AgentId } from "@/ipc/pty";
import { getSetting, keepSettingAside, projectsOfNodes, setSetting } from "@/ipc/db";
import { keepSaving } from "@/store/keepSaving";
import { nodesStore, terminalOf } from "@/store/nodes";
import { projectsStore } from "@/store/projects";
import { rememberWorkspaceProjects, workspaceProjectsStore } from "@/store/workspaceProjects";

/**
 * Links between two agents that stand on two canvases: two tabs of a project, or two projects. No wire can join them
 * (a wire is an element of one scene), so the link is kept here, once, outside both scenes, and each canvas draws it
 * from here (`@/canvas/overlay/ElsewhereCards`): neither scene holds half of a link, whatever is undone in either, or
 * while the other canvas is not on screen. Saved as one setting.
 *
 * A link is a permission to exchange messages (`@/mcp/elsewhereLinks`), and nothing else: it groups nobody, and gives
 * neither the other's screen, nor its boards, notes or drawings, nor a place in its family or its mission.
 */

export const ELSEWHERE_LINKS_KEY = "links.elsewhere";
const VERSION = 1;

/** The messages a link keeps, the newest last: what its cards show. */
export const KEPT_MESSAGES = 4;
/** Most characters kept of one. */
const KEPT_TEXT = 400;

/** One of the two agents, as it was last known: its project may not be open, and its node then is not in memory. */
export interface LinkEnd {
  nodeId: string;
  workspaceId: string;
  /** Null until Rust says which (a workspace read before the map was installed). */
  projectId: string | null;
  name: string;
  agent: AgentId;
}

export interface LinkMessage {
  /** The end that sent it, by its node's id. */
  from: string;
  text: string;
  at: number;
}

export interface ElsewhereLink {
  /** The link's own id, which the tools give an agent in place of the other's node id (`@/mcp/elsewhereLinks`). */
  id: string;
  ends: readonly [LinkEnd, LinkEnd];
  messages: readonly LinkMessage[];
  /** Where the user dragged the card that stands beside an end, from that end's corner, by its node's id. */
  offsets: Readonly<Record<string, { dx: number; dy: number }>>;
}

interface LinksState {
  links: readonly ElsewhereLink[];
  /** False until the saved ones were read: nothing is saved over links that were not. */
  loaded: boolean;
  /** The ends whose node is neither in memory nor in the database: closed for good, or deleted with their tab or project. */
  gone: ReadonlySet<string>;
  /** The link the user just made from the canvas on screen: its card is brought into view once. */
  fresh: string | null;
}

export const elsewhereLinksStore = createStore<LinksState>()(() => ({ links: [], loaded: false, gone: new Set(), fresh: null }));

export const useElsewhereLinks = () => useStore(elsewhereLinksStore, (s) => s.links);

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const text = (value: unknown): value is string => typeof value === "string" && value !== "";

function readEnd(raw: unknown): LinkEnd | null {
  if (!isRecord(raw) || !text(raw.nodeId) || !text(raw.workspaceId) || typeof raw.agent !== "string" || !Object.prototype.hasOwnProperty.call(AGENTS, raw.agent) || !isAgentCli(raw.agent as AgentId)) return null;
  return { nodeId: raw.nodeId, workspaceId: raw.workspaceId, projectId: text(raw.projectId) ? raw.projectId : null, name: typeof raw.name === "string" ? raw.name : "", agent: raw.agent as AgentId };
}

function readLink(raw: unknown): ElsewhereLink | null {
  if (!isRecord(raw) || !text(raw.id) || !Array.isArray(raw.ends) || raw.ends.length !== 2) return null;
  const [a, b] = raw.ends.map(readEnd);
  if (!a || !b || a.nodeId === b.nodeId) return null;
  const isEnd = (id: unknown) => id === a.nodeId || id === b.nodeId;
  const messages = (Array.isArray(raw.messages) ? raw.messages : []).flatMap((m): LinkMessage[] =>
    isRecord(m) && isEnd(m.from) && typeof m.text === "string" && typeof m.at === "number" ? [{ from: m.from as string, text: m.text, at: m.at }] : [],
  );
  const offsets = Object.fromEntries(
    Object.entries(isRecord(raw.offsets) ? raw.offsets : {}).flatMap(([id, at]) =>
      isEnd(id) && isRecord(at) && Number.isFinite(at.dx) && Number.isFinite(at.dy) ? [[id, { dx: at.dx as number, dy: at.dy as number }]] : [],
    ),
  );
  return { id: raw.id, ends: [a, b], messages: messages.slice(-KEPT_MESSAGES), offsets };
}

/** The saved links, and how much of them did not read: kept aside before a save replaces it. */
export function readLinks(raw: unknown): { links: ElsewhereLink[]; leftOut: "none" | "some" | "all" } {
  if (raw === null || raw === undefined) return { links: [], leftOut: "none" };
  if (!isRecord(raw) || raw.version !== VERSION || !Array.isArray(raw.links)) return { links: [], leftOut: "all" };
  const links = raw.links.flatMap((one) => readLink(one) ?? []);
  return { links, leftOut: links.length < raw.links.length ? "some" : "none" };
}

let reading: Promise<void> | null = null;

/** Reads the saved links, once. A failed read is tried again at the next call, and leaves nothing saved over them. */
export function loadElsewhereLinks(): Promise<void> {
  if (elsewhereLinksStore.getState().loaded) return Promise.resolve();
  reading ??= getSetting<unknown>(ELSEWHERE_LINKS_KEY)
    .then(async (raw) => {
      const { links, leftOut } = readLinks(raw);
      if (leftOut !== "none") await keepSettingAside(ELSEWHERE_LINKS_KEY, leftOut === "some");
      elsewhereLinksStore.setState({ links, loaded: true });
      await checkEnds();
    })
    .catch((error: unknown) => console.warn("links between canvases not read", error))
    .finally(() => {
      reading = null;
    });
  return reading;
}

function write(links: readonly ElsewhereLink[]) {
  elsewhereLinksStore.setState({ links });
  // What stands at the time it is written: a save tried again later never puts an older list back.
  void keepSaving(ELSEWHERE_LINKS_KEY, () => setSetting(ELSEWHERE_LINKS_KEY, { version: VERSION, links: elsewhereLinksStore.getState().links }));
}

const change = (id: string, next: (link: ElsewhereLink) => ElsewhereLink) =>
  write(elsewhereLinksStore.getState().links.map((link) => (link.id === id ? next(link) : link)));

/** The link between the two, either way round. */
export const linkBetween = (a: string, b: string): ElsewhereLink | undefined =>
  elsewhereLinksStore.getState().links.find(({ ends }) => (ends[0].nodeId === a && ends[1].nodeId === b) || (ends[0].nodeId === b && ends[1].nodeId === a));

/** A link as one of its ends sees it: itself, and the other. */
export interface SeenLink {
  link: ElsewhereLink;
  own: LinkEnd;
  peer: LinkEnd;
}

export function seenFrom(nodeId: string, links: readonly ElsewhereLink[] = elsewhereLinksStore.getState().links): SeenLink[] {
  return links.flatMap((link) => {
    const [a, b] = link.ends;
    if (a.nodeId === nodeId) return [{ link, own: a, peer: b }];
    return b.nodeId === nodeId ? [{ link, own: b, peer: a }] : [];
  });
}

/** An agent's end as it stands now, from its node; null when it is no agent in memory. */
export function endOf(nodeId: string): LinkEnd | null {
  const record = nodesStore.getState().nodes[nodeId];
  const payload = terminalOf(record);
  if (!record || !payload) return null;
  return { nodeId, workspaceId: record.workspaceId, projectId: workspaceProjectsStore.getState().projectOf[record.workspaceId] ?? null, name: payload.name, agent: payload.agent };
}

/**
 * Links the two, at once on both canvases. Who may be linked is asked before (`./standing` linkableElsewhere). Null when
 * nothing was made: the saved links are not read (they are asked for again), an end is no agent in memory, or both stand
 * on one canvas, where a wire joins them.
 */
export function addElsewhereLink(fromId: string, toId: string): ElsewhereLink | null {
  if (!elsewhereLinksStore.getState().loaded) {
    void loadElsewhereLinks();
    return null;
  }
  const [from, to] = [endOf(fromId), endOf(toId)];
  if (!from || !to || from.workspaceId === to.workspaceId) return null;
  const link = linkBetween(fromId, toId) ?? { id: crypto.randomUUID(), ends: [from, to] as const, messages: [], offsets: {} };
  if (!elsewhereLinksStore.getState().links.includes(link)) write([...elsewhereLinksStore.getState().links, link]);
  if (!from.projectId || !to.projectId) void checkEnds();
  return link;
}

/** Puts back a link taken away, as it was (an Undo); not over one made between the two since. */
export function restoreElsewhereLink(link: ElsewhereLink) {
  if (!linkBetween(link.ends[0].nodeId, link.ends[1].nodeId)) write([...elsewhereLinksStore.getState().links, link]);
}

/** Takes the link away from both canvases; whether it stood. */
export function removeElsewhereLink(id: string): boolean {
  const { links } = elsewhereLinksStore.getState();
  const kept = links.filter((link) => link.id !== id);
  if (kept.length === links.length) return false;
  write(kept);
  return true;
}

/** A message sent over the link: its cards show the last ones. */
export function noteElsewhereMessage(id: string, from: string, said: string) {
  const short = said.length > KEPT_TEXT ? `${said.slice(0, KEPT_TEXT - 1)}…` : said;
  change(id, (link) => ({ ...link, messages: [...link.messages, { from, text: short, at: Date.now() }].slice(-KEPT_MESSAGES) }));
}

/** The user dragged the card beside `nodeId`. */
export const moveElsewhereCard = (id: string, nodeId: string, offset: { dx: number; dy: number }) =>
  change(id, (link) => ({ ...link, offsets: { ...link.offsets, [nodeId]: offset } }));

/** Counts the looks: only the last one's answer is kept. */
let looks = 0;

/**
 * Asks the database for the ends whose node is not in memory: their project, or that they are gone. A link whose two
 * ends are gone has no canvas to stand on, and goes. An end in memory is never gone: a closed one may come back by an undo.
 */
async function checkEnds(): Promise<void> {
  const look = ++looks;
  const { links } = elsewhereLinksStore.getState();
  const { nodes } = nodesStore.getState();
  const ends = links.flatMap((link) => link.ends);
  const away = [...new Set(ends.filter((end) => !nodes[end.nodeId]).map((end) => end.nodeId))];
  const unplaced = ends.filter((end) => nodes[end.nodeId] && !end.projectId && !workspaceProjectsStore.getState().projectOf[end.workspaceId]).map((end) => end.nodeId);
  if (away.length === 0 && unplaced.length === 0) {
    if (elsewhereLinksStore.getState().gone.size > 0) elsewhereLinksStore.setState({ gone: new Set() });
    return;
  }
  try {
    const found = await projectsOfNodes([...away, ...unplaced]);
    if (look !== looks) return;
    rememberWorkspaceProjects(ends.flatMap((end) => (found[end.nodeId] ? [[end.workspaceId, found[end.nodeId]] as const] : [])));
    const gone = new Set(away.filter((id) => !found[id] && !nodesStore.getState().nodes[id]));
    elsewhereLinksStore.setState({ gone });
    const { links: now } = elsewhereLinksStore.getState();
    const kept = now.filter((link) => !link.ends.every((end) => gone.has(end.nodeId)));
    if (kept.length < now.length) write(kept);
    refreshEnds();
  } catch (error) {
    console.warn("ends of the links between canvases not looked up", error);
  }
}

/** Keeps what a link says of its ends current: an agent renamed, or switched to another CLI; the project of one not placed yet. */
function refreshEnds() {
  const { links } = elsewhereLinksStore.getState();
  let changed = false;
  const fresh = (end: LinkEnd): LinkEnd => {
    const now = endOf(end.nodeId);
    const projectId = now?.projectId ?? workspaceProjectsStore.getState().projectOf[end.workspaceId] ?? end.projectId;
    // A terminal whose agent quit for a shell of its own is told by its standing, not by its CLI.
    const next = now && isAgentCli(now.agent) ? { ...now, projectId } : { ...end, projectId };
    if (next.name === end.name && next.agent === end.agent && next.projectId === end.projectId && next.workspaceId === end.workspaceId) return end;
    changed = true;
    return next;
  };
  const next = links.map((link) => {
    const ends = [fresh(link.ends[0]), fresh(link.ends[1])] as const;
    return ends[0] === link.ends[0] && ends[1] === link.ends[1] ? link : { ...link, ends };
  });
  if (changed) write(next);
}

/** For the app's life: the links follow their agents' names, and the tabs and projects deleted. */
export function installElsewhereLinks(): () => void {
  const away = (nodes: Readonly<Record<string, unknown>>) =>
    elsewhereLinksStore
      .getState()
      .links.flatMap(({ ends }) => ends.flatMap(({ nodeId }) => (nodes[nodeId] ? [] : [nodeId])))
      .join();
  let before = away(nodesStore.getState().nodes);
  const offNodes = nodesStore.subscribe(({ nodes }) => {
    if (elsewhereLinksStore.getState().links.length === 0) return;
    const now = away(nodes);
    if (now !== before) void checkEnds();
    before = now;
    refreshEnds();
  });
  const offProjects = projectsStore.subscribe((state, previous) => {
    if (state.projects.length !== previous.projects.length && elsewhereLinksStore.getState().links.length > 0) void checkEnds();
  });
  return () => {
    offNodes();
    offProjects();
  };
}
