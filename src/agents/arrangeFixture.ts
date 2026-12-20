import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { createGroupFrame } from "@/canvas/groups";
import { createNodeElement, NODE_SIZE, type NodeKind } from "@/canvas/nodeElement";
import type { TerminalPayload } from "@/nodes/types";
import type { NodeRecord } from "@/store/nodes";
import { createWire, withWireForms, type WireFlags } from "./wires";

/**
 * For tests: a canvas with all that an Arrange has to keep together (arrangeFamily.test.ts). A family in its group: LEAD, its
 * quick note, board and output, and five sub-agents, three at work (s1 with a quick note) and two finished, s3 (with a
 * quick note and an output of its own) and s4, which fold in the strip once the scene is settled
 * (./families.ts `familiesSettled`). Each sub-agent but s5 is linked to the board its parent is linked to (not drawn),
 * and two messages passed. Beside it, a group of two agents that opened nobody, one with a quick note, and two agents in no
 * group, one with a quick note.
 */

export const LEAD = "lead";
export const FAMILY = "family";
export const PAIR = "pair";
export const SUBS = ["s1", "s2", "s3", "s4", "s5"] as const;
export const FINISHED = ["s3", "s4"] as const;
/** Each quick note's host. */
export const NOTES: Readonly<Record<string, string>> = { "n-lead": LEAD, "n-s1": "s1", "n-s3": "s3", "n-p1": "p1", "n-solo": "solo" };
/** Each output's agent, and the board's. */
export const MADE: Readonly<Record<string, string>> = { out: LEAD, board: LEAD, "out-s3": "s3" };
export const MEMBERS: Readonly<Record<string, readonly string[]>> = { [FAMILY]: [LEAD, ...SUBS, ...Object.keys(MADE)], [PAIR]: ["p1", "p2"] };
export const LOOSE = ["solo", "alone"] as const;

const CARD = { width: 280, height: 68 };

export const spawnerIn = (id: string): string | null => ((SUBS as readonly string[]).includes(id) ? LEAD : null);

const node = (kind: NodeKind, id: string, x: number, y: number, frameId: string | null, data: Record<string, unknown> = {}, size = NODE_SIZE[kind]) => {
  const element = createNodeElement(kind, { x: 0, y: 0 });
  return { ...element, id, link: element.link!.replace(element.id, id), x, y, ...size, frameId, customData: { ...element.customData, ...data } } as unknown as ExcalidrawElement;
};

/** The canvas, nothing settled yet: run `familiesSettled` on it for the canvas as it is opened. */
export function arrangeScene(): ExcalidrawElement[] {
  const agents = [
    node("terminal", LEAD, 40, 60, FAMILY),
    ...SUBS.map((id, i) => node("terminal", id, 900, 60 + i * 500, FAMILY, {}, (FINISHED as readonly string[]).includes(id) ? CARD : NODE_SIZE.terminal)),
    node("terminal", "p1", 2640, 60, PAIR),
    node("terminal", "p2", 2640, 560, PAIR),
    node("terminal", "solo", 2600, 1300, null),
    node("terminal", "alone", 3700, 1300, null),
  ];
  const made = [
    node("kanban", "board", 40, 560, FAMILY, { attachedTo: LEAD }),
    node("output", "out", 40, 1020, FAMILY, { attachedTo: LEAD }),
    node("output", "out-s3", 1700, 1060, FAMILY, { attachedTo: "s3" }),
  ];
  const by = (id: string) => [...agents, ...made].find((e) => e.id === id)!;
  const notes = Object.entries(NOTES).map(([id, host]) =>
    node("note", id, by(host).x + by(host).width + 16, by(host).y, null, { note: { of: host, x: "right", dx: 16, y: "top", dy: 0 }, agentNote: true }),
  );
  const group = (id: string, name: string, rect: { x: number; y: number; width: number; height: number }) =>
    ({ ...createGroupFrame(rect, name, { role: "general", pantheon: "marvel" }), id }) as unknown as ExcalidrawElement;
  const wire = (from: string, to: string, flags: WireFlags = {}) => ({ ...createWire(by(from), by(to), "calm", flags), id: `w-${from}-${to}` }) as unknown as ExcalidrawElement;
  const wires = [
    wire(LEAD, "board"),
    wire(LEAD, "out"),
    wire("s3", "out-s3"),
    ...SUBS.map((id) => wire(LEAD, id, { spawn: true })),
    ...["s1", "s2", "s3", "s4"].map((id) => wire(id, "board")),
    wire("s1", "s5", { talk: true }),
    wire("s3", "s2", { talk: true }),
  ];
  const bound = (e: ExcalidrawElement) => ({
    ...e,
    boundElements: wires.filter((w) => w.type === "arrow" && (w.startBinding?.elementId === e.id || w.endBinding?.elementId === e.id)).map((w) => ({ id: w.id, type: "arrow" as const })),
  });
  return [
    ...withWireForms([
      ...[...agents, ...made].filter((e) => e.frameId === FAMILY).map(bound),
      group(FAMILY, "Storm's sub-agents", { x: 0, y: 0, width: 2400, height: 2700 }),
      ...agents.filter((e) => e.frameId === PAIR),
      group(PAIR, "Reviewers", { x: 2600, y: 0, width: 1100, height: 1060 }),
      ...agents.filter((e) => e.frameId === null),
      ...notes,
      ...wires,
    ] as ExcalidrawElement[]),
  ];
}

const NAMES: Readonly<Record<string, [string, string]>> = {
  [LEAD]: ["Storm", "Ship the checkout page"],
  s1: ["Thor", "Build the form"],
  s2: ["Rogue", "Write the tests"],
  s3: ["Vision", "Measure the page"],
  s4: ["Gamora", "Check the links"],
  s5: ["Loki", "Fix the total"],
  p1: ["Wasp", "Review the form"],
  p2: ["Falcon", "Review the tests"],
  solo: ["Nebula", "Read the logs"],
  alone: ["Mantis", "Update the docs"],
};

/** The nodes' records, `finished` reported done and shrunk to their cards. */
export function arrangeRecords(workspaceId = "w", finished: readonly string[] = FINISHED): Record<string, NodeRecord> {
  const terminal = (id: string): NodeRecord => {
    const [name, title] = NAMES[id];
    const payload: TerminalPayload = { title, name, agent: "claude", cwd: "/", shell: "default", command: "" };
    const spawnedBy = spawnerIn(id);
    if (spawnedBy) payload.spawnedBy = spawnedBy;
    if (finished.includes(id)) Object.assign(payload, { minimized: true, expandedWidth: NODE_SIZE.terminal.width, expandedHeight: NODE_SIZE.terminal.height, lastReport: { status: "done", summary: `${title}: done` } });
    return { workspaceId, kind: "terminal", payload };
  };
  const output = (source: string, title: string, ui: string): NodeRecord => ({ workspaceId, kind: "output", payload: { title, source, ui, updatedAt: 0 } });
  const cards = Object.fromEntries(["Build the form", "Write the tests", "Fix the total"].map((title, i) => [`c${i}`, { id: `c${i}`, title }]));
  const board = {
    columns: [
      { id: "todo", title: "To do", cardIds: [] },
      { id: "doing", title: "In progress", cardIds: Object.keys(cards) },
      { id: "done", title: "Done", cardIds: [] },
    ],
    cards,
  };
  return {
    ...Object.fromEntries(Object.keys(NAMES).map((id) => [id, terminal(id)])),
    out: output(LEAD, "Checkout plan", "## Checkout plan\n\n- Form\n- Tests\n- Total"),
    "out-s3": output("s3", "Page timings", "## Page timings\n\n- First paint: 0.8 s\n- Ready: 1.4 s"),
    board: { workspaceId, kind: "kanban", payload: board } as unknown as NodeRecord,
    ...Object.fromEntries(Object.entries(NOTES).map(([id, host]) => [id, { workspaceId, kind: "note", payload: { text: `${NAMES[host][1]}\nFirst step\nThen check it` } } as NodeRecord])),
  };
}
