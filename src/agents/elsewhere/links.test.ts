// @vitest-environment happy-dom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { mockIPC } from "@tauri-apps/api/mocks";
import { nodesStore } from "@/store/nodes";
import { projectsStore } from "@/store/projects";
import { workspaceProjectsStore } from "@/store/workspaceProjects";
import {
  addElsewhereLink,
  ELSEWHERE_LINKS_KEY,
  elsewhereLinksStore,
  installElsewhereLinks,
  KEPT_MESSAGES,
  loadElsewhereLinks,
  moveElsewhereCard,
  noteElsewhereMessage,
  readLinks,
  removeElsewhereLink,
  restoreElsewhereLink,
  seenFrom,
  type LinkEnd,
} from "./links";
import { placeOf, standingOf } from "./standing";

vi.mock("@excalidraw/excalidraw", () => ({}));

/** The settings as saved, what was kept aside, and the nodes the database still has, by their project. */
let saved: Record<string, unknown> = {};
let aside: string[] = [];
let inDatabase: Record<string, string> = {};

const create = (id: string, workspaceId: string, name: string) =>
  nodesStore.getState().create(id, { workspaceId, kind: "terminal", payload: { title: "", name, agent: "claude", cwd: "C:/code", shell: "default", command: "" } });
const end = (nodeId: string, workspaceId: string, projectId: string | null, name = nodeId): LinkEnd => ({ nodeId, workspaceId, projectId, name, agent: "claude" });
const links = () => elsewhereLinksStore.getState().links;
const ids = () => links().map((l) => l.id);
const kept = () => (saved[ELSEWHERE_LINKS_KEY] as { links: { id: string }[] } | undefined)?.links;

beforeAll(async () => {
  mockIPC((command, args) => {
    const { key = "", value, nodeIds = [] } = (args ?? {}) as { key?: string; value?: unknown; nodeIds?: string[] };
    if (command === "get_setting") return saved[key] ?? null;
    if (command === "set_setting") saved = { ...saved, [key]: value };
    if (command === "keep_setting") aside.push(key);
    if (command === "projects_of_nodes") return Object.fromEntries(nodeIds.filter((id) => inDatabase[id]).map((id) => [id, inDatabase[id]]));
    return null;
  });
  projectsStore.setState({ view: "project", activeId: "web", projects: [{ id: "web", name: "example-web" }, { id: "api", name: "example-api" }] as never });
  workspaceProjectsStore.setState({ projectOf: { w1: "web", w2: "api" } });
  await create("storm", "w1", "Storm");
  await create("loki", "w2", "Loki");
});
beforeEach(() => {
  saved = {};
  aside = [];
  inDatabase = {};
  elsewhereLinksStore.setState({ links: [], loaded: true, gone: new Set() });
});

const load = async (value: unknown) => {
  saved = { [ELSEWHERE_LINKS_KEY]: value };
  elsewhereLinksStore.setState({ links: [], loaded: false, gone: new Set() });
  await loadElsewhereLinks();
};
const stored = (id: string, a: LinkEnd, b: LinkEnd) => ({ id, ends: [a, b], messages: [], offsets: {} });

describe("a link between two canvases", () => {
  it("is one, seen from either end, and made once", async () => {
    const link = addElsewhereLink("storm", "loki")!;
    expect(addElsewhereLink("loki", "storm")).toBe(link);
    expect(links()).toHaveLength(1);
    expect(seenFrom("storm")[0].peer).toMatchObject({ nodeId: "loki", projectId: "api", name: "Loki" });
    expect(seenFrom("loki")[0].peer).toMatchObject({ nodeId: "storm", projectId: "web", name: "Storm" });
    await vi.waitFor(() => expect(kept()).toHaveLength(1));
  });

  it("is none between two agents of one canvas, where a wire joins them", async () => {
    await create("thor", "w1", "Thor");
    expect(addElsewhereLink("storm", "thor")).toBeNull();
    expect(links()).toEqual([]);
  });

  it("goes from both ends at once, and comes back as it was, never twice", () => {
    const link = addElsewhereLink("storm", "loki")!;
    noteElsewhereMessage(link.id, "storm", "Hi");
    const [whole] = links();
    expect(removeElsewhereLink(link.id)).toBe(true);
    expect([seenFrom("storm"), seenFrom("loki")]).toEqual([[], []]);
    expect(removeElsewhereLink(link.id)).toBe(false);
    restoreElsewhereLink(whole);
    restoreElsewhereLink(whole);
    expect(links()).toEqual([whole]);
  });

  it("keeps its last messages, each cut short, and where each card was put", () => {
    const link = addElsewhereLink("storm", "loki")!;
    for (let i = 0; i < KEPT_MESSAGES + 2; i++) noteElsewhereMessage(link.id, i % 2 ? "loki" : "storm", `message ${i}`);
    noteElsewhereMessage(link.id, "storm", "x".repeat(5000));
    moveElsewhereCard(link.id, "loki", { dx: 900, dy: -20 });
    expect(links()[0].messages).toHaveLength(KEPT_MESSAGES);
    expect(links()[0].messages.at(-2)!.text).toBe(`message ${KEPT_MESSAGES + 1}`);
    expect(links()[0].messages.at(-1)!.text).toHaveLength(400);
    expect(links()[0].offsets).toEqual({ loki: { dx: 900, dy: -20 } });
  });
});

describe("the saved links", () => {
  it("read back as they were written", async () => {
    const link = addElsewhereLink("storm", "loki")!;
    noteElsewhereMessage(link.id, "loki", "Hi");
    const before = links();
    await vi.waitFor(() => expect((kept()?.[0] as { messages?: unknown[] }).messages).toHaveLength(1));
    await load(JSON.parse(JSON.stringify(saved[ELSEWHERE_LINKS_KEY])));
    expect(links()).toEqual(before);
    expect(aside).toEqual([]);
  });

  it("are kept aside when they do not all read, and the rest stands", async () => {
    const good = stored("l1", end("storm", "w1", "web", "Storm"), end("loki", "w2", "api", "Loki"));
    await load({ version: 1, links: [good, { id: "l2", ends: [end("storm", "w1", "web")] }, { ...good, id: "l3", ends: [{ ...good.ends[0], agent: "constructor" }, good.ends[1]] }] });
    expect(ids()).toEqual(["l1"]);
    expect(aside).toEqual([ELSEWHERE_LINKS_KEY]);
    // A newer version's: none is read, and none lost.
    expect(readLinks({ version: 2, links: [good] })).toEqual({ links: [], leftOut: "all" });
  });

  it("say at the start which agents are gone for good, and drop a link with nobody left", async () => {
    inDatabase = { away: "api" };
    await load({
      version: 1,
      links: [
        stored("stands", end("storm", "w1", "web", "Storm"), end("away", "w9", null, "Away")),
        stored("closed", end("storm", "w1", "web", "Storm"), end("ghost", "w9", "api", "Ghost")),
        stored("nobody", end("ghost", "w9", "api"), end("spectre", "w8", "web")),
      ],
    });
    expect(ids()).toEqual(["stands", "closed"]);
    const [stands, closed] = seenFrom("storm");
    // Its project was found, and it is not open.
    expect(stands.peer.projectId).toBe("api");
    expect(standingOf(stands.peer, stands.own)).toBe("projectClosed");
    expect(placeOf(stands.peer, stands.own)).toEqual({ kind: "project", name: "example-api" });
    expect(standingOf(closed.peer, closed.own)).toBe("closed");
  });
});

describe("for the app's life", () => {
  let off: () => void = () => undefined;
  afterEach(() => off());

  it("a link follows its agents' names, and a tab deleted with its agent", async () => {
    await create("hulk", "w3", "Hulk");
    workspaceProjectsStore.setState({ projectOf: { ...workspaceProjectsStore.getState().projectOf, w3: "api" } });
    const link = addElsewhereLink("storm", "hulk")!;
    off = installElsewhereLinks();
    nodesStore.getState().update("hulk", { name: "Bruce" });
    expect(seenFrom("storm")[0].peer.name).toBe("Bruce");
    // Closed, it may come back by an undo: the link stands, and says so.
    nodesStore.getState().close("hulk");
    expect(standingOf(seenFrom("storm")[0].peer, seenFrom("storm")[0].own)).toBe("closed");
    expect(ids()).toEqual([link.id]);
    nodesStore.getState().forgetWorkspace("w3");
    await vi.waitFor(() => expect(elsewhereLinksStore.getState().gone).toEqual(new Set(["hulk"])));
    expect(ids()).toEqual([link.id]);
    expect(standingOf(seenFrom("storm")[0].peer, seenFrom("storm")[0].own)).toBe("closed");
  });
});
