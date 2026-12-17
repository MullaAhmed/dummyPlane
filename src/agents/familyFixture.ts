import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { createGroupFrame } from "@/canvas/groups";
import { createNodeElement } from "@/canvas/nodeElement";
import type { TerminalPayload } from "@/nodes/types";
import { createWire, withWireForms } from "./wires";

/**
 * For tests: the group a user found "a mess and hard to follow" on 2026-12-17, its shape alone (no name, no text of
 * theirs). A parent with its board and its note, nine sub-agents, two of them opened by the first one: a wire from each
 * opener, eight to the board (seven of them from a sub-agent whose opener has the board already) and two where a message
 * passed, nineteen in all. Its sub-agents k1 to k5 stand in rows of four and are pinned: the group's own Arrange (the
 * tree) put them there, and a nudge of k1 by 7 px made that layout give way, which pinned every sub-agent where it stood.
 */

export const ROOT = "root";
export const BOARD = "board";
export const NOTE = "note";
export const FRAME = "group";
/** The parent's own sub-agents, in the order they were opened; `k1a` and `k1b` are k1's. */
export const KIDS = ["k1", "k2", "k3", "k4", "k5", "k6", "k7"] as const;
export const GRANDKIDS = ["k1a", "k1b"] as const;
export const SUBS: readonly string[] = [...KIDS, ...GRANDKIDS];

const CARD = { width: 280, height: 68 };
const FULL = { width: 720, height: 440 };

/** Where each stood in the frame, as it was saved. */
const PLACES: Record<string, [number, number]> = {
  [ROOT]: [33.4, 44.3],
  [BOARD]: [1117.3, 128.7],
  k1: [38.7, 794.7],
  k2: [784, 801.3],
  k3: [1536, 801.3],
  k4: [2288, 801.3],
  k5: [32, 1337.3],
  k6: [1096, 584.7],
  k1a: [414.7, 794.7],
  k1b: [414.7, 918.7],
  k7: [1096, 708.7],
};
const PINNED = new Set(["k1", "k2", "k3", "k4", "k5"]);
/** The sub-agents the parent gave a card of the board: each has its own link to it. */
const ON_BOARD = ["k1", "k2", "k3", "k4", "k5", "k6", "k7"];
/** Who messaged whom. */
const TALKS: [string, string][] = [
  ["k6", "k3"],
  ["k7", "k1"],
];

export const openerOf = (id: string): string | null => ((GRANDKIDS as readonly string[]).includes(id) ? "k1" : (KIDS as readonly string[]).includes(id) ? ROOT : null);

const node = (kind: "terminal" | "kanban" | "note", id: string, rect: { x: number; y: number; width: number; height: number }, data: Record<string, unknown> = {}, frameId: string | null = FRAME) => {
  const element = createNodeElement(kind, { x: 0, y: 0 });
  return { ...element, id, link: element.link!.replace(element.id, id), ...rect, frameId, customData: { ...element.customData, ...data } } as unknown as ExcalidrawElement;
};

/** The saved scene: the frame at `origin`, the sub-agents in `open` at a terminal's size and the others at their card's. */
export function messyFamily(open: readonly string[] = [], origin = { x: 0, y: 0 }): ExcalidrawElement[] {
  const at = (id: string, size: { width: number; height: number }) => ({ x: origin.x + PLACES[id][0], y: origin.y + PLACES[id][1], ...size });
  const root = node("terminal", ROOT, at(ROOT, FULL));
  const board = node("kanban", BOARD, at(BOARD, { width: 1258, height: 400 }), { attachedTo: ROOT });
  const subs = SUBS.map((id) => node("terminal", id, at(id, open.includes(id) ? FULL : CARD), PINNED.has(id) ? { pinned: true } : {}));
  const note = node("note", NOTE, { x: root.x + FULL.width + 16, y: root.y, width: 280, height: 200 }, { note: { of: ROOT, x: "right", dx: 16, y: "top", dy: 0 }, agentNote: true }, null);
  const frame = { ...createGroupFrame({ ...origin, width: 3792, height: 2289.3 }, "Batman's sub-agents", { role: "general", pantheon: "dc" }), id: FRAME } as unknown as ExcalidrawElement;
  const nodes = [root, board, ...subs];
  const by = (id: string) => nodes.find((e) => e.id === id)!;
  const wires = [
    { ...createWire(root, board, "expressive"), id: "w-root-board" },
    ...SUBS.map((id) => ({ ...createWire(by(openerOf(id)!), by(id), "expressive", true), id: `w-${id}` })),
    ...ON_BOARD.map((id) => ({ ...createWire(by(id), board, "expressive"), id: `w-${id}-board` })),
    ...TALKS.map(([a, b]) => ({ ...createWire(by(a), by(b), "expressive", { talk: true }), id: `w-${a}-${b}` })),
  ] as unknown as ExcalidrawElement[];
  const bound = (e: ExcalidrawElement) => ({
    ...e,
    boundElements: wires.filter((w) => w.type === "arrow" && (w.startBinding?.elementId === e.id || w.endBinding?.elementId === e.id)).map((w) => ({ id: w.id, type: "arrow" as const })),
  });
  return [...withWireForms([...nodes.map(bound), note, frame, ...wires] as ExcalidrawElement[])];
}

/** The nodes' records: `finished` reported done and shrank to their card, `cards` shrank to theirs with no report, the others at work. */
export function messyRecords(finished: readonly string[] = [], workspaceId = "w", cards: readonly string[] = []) {
  const terminal = (id: string) => {
    const payload: TerminalPayload = { title: `Task of ${id}`, name: id, agent: "claude", cwd: "/", shell: "default", command: "" };
    const spawnedBy = openerOf(id);
    if (spawnedBy) payload.spawnedBy = spawnedBy;
    if (finished.includes(id) || cards.includes(id)) Object.assign(payload, { minimized: true, expandedWidth: FULL.width, expandedHeight: FULL.height });
    if (finished.includes(id)) payload.lastReport = { status: "done", summary: `${id} is done` };
    return { workspaceId, kind: "terminal" as const, payload };
  };
  return Object.fromEntries([ROOT, ...SUBS].map((id) => [id, terminal(id)]));
}
