import { afterEach, expect, it, vi } from "vitest";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { closingNeedsAsk } from "@/agents/closeAsk";
import { uiStore } from "@/store/ui";
import { deletionToAsk, installDeleteAsk } from "./deleteAsk";
import { nodeLink, toStoredKind, type NodeKind } from "./nodeElement";

// Excalidraw does not load under Vitest (roughjs).
vi.mock("@excalidraw/excalidraw", () => ({}));
vi.mock("@/agents/closeAsk", () => ({ closingNeedsAsk: vi.fn((id: string) => id === "chat" || id === "fleet") }));

const shape = (id: string, fields: Record<string, unknown> = {}) =>
  ({ id, type: "rectangle", x: 0, y: 0, width: 10, height: 10, isDeleted: false, frameId: null, groupIds: [], containerId: null, version: 1, ...fields }) as unknown as ExcalidrawElement;
const node = (id: string, kind: NodeKind, fields: Record<string, unknown> = {}) => shape(id, { type: "embeddable", link: nodeLink(kind, id), customData: { kind: toStoredKind(kind) }, ...fields });
const wire = (id: string, from: string, to: string) => shape(id, { type: "arrow", startBinding: { elementId: from }, endBinding: { elementId: to }, customData: { dummyplane: { kind: "wire" } } });
const selecting = (...ids: string[]) => ({ selectedElementIds: Object.fromEntries(ids.map((id) => [id, true as const])), editingLinearElement: null });
const running = (id: string) => vi.mocked(closingNeedsAsk)(id);

afterEach(() => uiStore.getState().setClosing(null));

it("asks nothing when no agent that runs is selected", () => {
  const scene = [node("chat", "terminal"), node("asleep", "terminal"), node("n", "note")];
  expect(deletionToAsk(scene, selecting("asleep", "n"), running)).toBeNull();
  expect(deletionToAsk(scene, selecting(), running)).toBeNull();
});

it("names the sleeping agent selected with a running one, after it, and takes both", () => {
  const scene = [node("asleep", "terminal"), node("chat", "terminal")];
  expect(deletionToAsk(scene, selecting("asleep", "chat"), running)).toEqual({ agents: ["chat", "asleep"], remove: ["asleep", "chat"], stopped: ["asleep"] });
});

it("counts all the rest of the selection: a note, a link, drawings (grouped ones as one, a shape's text with it)", () => {
  const scene = [
    node("chat", "terminal"),
    node("fleet", "fleet"),
    node("n", "note"),
    wire("w", "chat", "fleet"),
    shape("box"),
    shape("words", { type: "text", containerId: "box" }),
    shape("g1", { groupIds: ["g"] }),
    shape("g2", { groupIds: ["g"] }),
    shape("kept"),
  ];
  expect(deletionToAsk(scene, selecting("chat", "fleet", "n", "w", "box", "g1", "g2"), running)).toEqual({
    agents: ["chat", "fleet"],
    remove: ["chat", "fleet", "n", "w", "box", "words", "g1", "g2"],
    others: { note: 1, link: 1, drawing: 2 },
  });
});

it("leaves what a selected group's frame holds, out of the group", () => {
  const scene = [shape("group", { type: "frame" }), node("inside", "terminal", { frameId: "group" }), node("chat", "terminal")];
  expect(deletionToAsk(scene, selecting("group", "chat"), running)).toEqual({ agents: ["chat"], remove: ["group", "chat"], release: ["inside"], others: { group: 1 } });
});

it("leaves the key to a line whose points are being edited", () => {
  const editing = { ...selecting("chat"), editingLinearElement: {} } as unknown as Parameters<typeof deletionToAsk>[1];
  expect(deletionToAsk([node("chat", "terminal")], editing, running)).toBeNull();
});

it("holds Excalidraw's delete and opens the question, the scene untouched; lets it go on otherwise", () => {
  const ask = () => (globalThis as { dpAskDelete?: (elements: readonly ExcalidrawElement[], state: unknown) => boolean }).dpAskDelete;
  const stop = installDeleteAsk();
  const scene = [node("chat", "terminal"), node("asleep", "terminal"), wire("w", "chat", "asleep")];
  const before = structuredClone(scene);
  expect(ask()!(scene, selecting("chat", "asleep"))).toBe(true);
  expect(uiStore.getState().closing).toMatchObject({ agents: ["chat", "asleep"], stopped: ["asleep"] });
  expect(scene).toEqual(before);
  uiStore.getState().setClosing(null);
  expect(ask()!(scene, selecting("asleep"))).toBe(false);
  expect(uiStore.getState().closing).toBeNull();
  stop();
  expect(ask()).toBeUndefined();
});
