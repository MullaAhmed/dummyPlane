// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { projectsStore } from "@/store/projects";
import { nodesStore, type NodeRecord } from "@/store/nodes";
import { workspacesStore } from "@/store/workspaces";

/* The page is loaded anew each time the Chat view opens: opened with nothing asked for, it stands where it was left. */

const engine = vi.hoisted(() => ({ chats: {} as Record<string, { inside: boolean; archivedAt?: string }> }));
vi.mock("@excalidraw/excalidraw", () => ({}));
vi.mock("@/engine/manage/live", () => ({ chatChanges: { view: () => engine.chats } }));
const { notePlace, placeFor } = await import("./place");

const record = (threadId: string) => ({ workspaceId: "w", kind: "terminal", payload: { title: "", name: threadId, agent: "claude", cwd: "C:/api", shell: "default", command: "", engine: { threadId, model: "m" } } }) as NodeRecord;

beforeEach(() => {
  engine.chats = { hulk: { inside: false }, closed: { inside: false }, inner: { inside: true }, away: { inside: false, archivedAt: "2026-12-28T10:00:00.000Z" } };
  nodesStore.setState({ nodes: { h: record("hulk") } });
  workspacesStore.setState({ projectId: "p" });
  projectsStore.setState({ activeId: "p" });
});

const left = (path: string, shown?: string) => {
  notePlace(path);
  return placeFor("env", shown);
};

describe("the place the page is opened on again", () => {
  it("is the new chat being written, whatever chat has a card", () => {
    expect(left("/draft/d1", "hulk")).toBe("/draft/d1");
  });

  it("is the chat it showed: one with a card, a sub-agent's of the page, an archived one", () => {
    for (const thread of ["hulk", "inner", "away"]) expect(left(`/env/${thread}`, "hulk")).toBe(`/env/${thread}`);
  });

  it("is not a chat whose card was closed since, nor a deleted one, nor another engine's: opening it would bring the card back, or an empty new chat", () => {
    for (const path of ["/env/closed", "/env/deleted", "/0b9d6c1e-2f34-4c55-9a77-1d2e3f405162/hulk", "/"]) expect(left(path, "hulk")).toBeUndefined();
  });

  it("is one of the page's own screens, and stays of the project it was left in", () => {
    expect(left("/settings/archived", "hulk")).toBe("/settings/archived");
    workspacesStore.setState({ projectId: "q" });
    projectsStore.setState({ activeId: "q" });
    expect(placeFor("env", "hulk")).toBeUndefined();
  });
});
