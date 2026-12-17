import { describe, expect, it } from "vitest";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { createGroupFrame, type Rect } from "@/canvas/groups";
import { createNodeElement, NODE_SIZE } from "@/canvas/nodeElement";
import {
  AGENT_NOTE,
  footprint,
  isNoteAway,
  standsApart,
  linkFor,
  LEFT_WITH_HOST,
  noteChanges,
  noteHostsOf,
  noteLinkOf,
  notesClearOfNodes,
  notesLeavingWith,
  noteSpotFor,
  relinkNotes,
  remapCopiedNotes,
  revivableNotes,
  settleNotes,
  withNoteLink,
  withNotesLeft,
  withNotesRevived,
  AWAY_GAP,
  NOTE_GAP,
} from "./link";

function node(kind: "terminal" | "fleet" | "note", id: string, rect: Partial<Rect> = {}): ExcalidrawElement {
  const element = createNodeElement(kind, { x: 0, y: 0 });
  const { width, height } = NODE_SIZE[kind];
  return { ...element, id, x: 0, y: 0, width, height, ...rect } as ExcalidrawElement;
}

/** A note beside `host`, where `rect` puts it, linked from there. */
function noteOf(id: string, host: ExcalidrawElement, rect: Partial<Rect>): ExcalidrawElement {
  const note = node("note", id, rect);
  return { ...note, customData: withNoteLink(note.customData, linkFor(host.id, note, host)) };
}

const at = (elements: readonly ExcalidrawElement[], id: string) => {
  const e = elements.find((x) => x.id === id)!;
  return { x: e.x, y: e.y };
};
const moved = (e: ExcalidrawElement, fields: Partial<ExcalidrawElement>) => ({ ...e, ...fields, version: e.version + 1 }) as ExcalidrawElement;

describe("a note's link to its host", () => {
  const host = node("terminal", "batman", { x: 100, y: 50 });

  it("measures a note right of the host from its right edge, one under it from its bottom", () => {
    expect(linkFor("batman", { x: 836, y: 50, width: 280, height: 200 }, host)).toEqual({ of: "batman", x: "right", dx: 16, y: "top", dy: 0 });
    expect(linkFor("batman", { x: 100, y: 506, width: 280, height: 200 }, host)).toEqual({ of: "batman", x: "left", dx: 0, y: "bottom", dy: 16 });
    expect(linkFor("batman", { x: -200, y: 30, width: 280, height: 200 }, host)).toEqual({ of: "batman", x: "left", dx: -300, y: "top", dy: -20 });
  });

  it("puts the note back where its link says, whatever the host's size", () => {
    const link = linkFor("batman", { x: 836, y: 306, width: 280, height: 200 }, host);
    expect(noteSpotFor(link, host)).toEqual({ x: 836, y: 306 });
    // Shrunk to a card from its top-left corner: the note stays beside its right edge.
    expect(noteSpotFor(link, { x: 100, y: 50, width: 280, height: 68 })).toEqual({ x: 396, y: 306 });
  });

  it("reads only a well-formed link", () => {
    const note = node("note", "n1");
    expect(noteLinkOf(note)).toBeNull();
    expect(noteLinkOf({ ...note, customData: { ...note.customData, note: { of: "batman", dx: "1", dy: 0 } } })).toBeNull();
    expect(noteLinkOf({ ...node("terminal", "t"), customData: { kind: "terminal", note: { of: "x", dx: 0, dy: 0 } } })).toBeNull();
    expect(noteLinkOf({ ...note, customData: { ...note.customData, note: { of: "batman", x: "left", dx: 1, y: "bottom", dy: 2 } } })).toEqual({
      of: "batman",
      x: "left",
      dx: 1,
      y: "bottom",
      dy: 2,
    });
  });
});

describe("settleNotes: a note follows its host", () => {
  const host = node("terminal", "batman", { x: 0, y: 0 });
  const note = noteOf("n1", host, { x: 736, y: 0 });

  it("moves the note by its host's move, and changes nothing a second time", () => {
    const scene = [moved(host, { x: 500, y: 300 }), note];
    const settled = settleNotes(scene);
    expect(at(settled, "n1")).toEqual({ x: 1236, y: 300 });
    expect(settled.find((e) => e.id === "n1")!.version).toBe(note.version + 1);
    expect(settleNotes(settled)).toBe(settled);
  });

  it("keeps the note beside a host minimized to a card, then expanded again", () => {
    const card = settleNotes([moved(host, { width: 280, height: 68 }), note]);
    expect(at(card, "n1")).toEqual({ x: 296, y: 0 });
    const expanded = settleNotes([moved(host, { width: 720, height: 440 }), card[1]]);
    expect(at(expanded, "n1")).toEqual({ x: 736, y: 0 });
  });

  it("leaves a note alone once its host is gone, and takes it out of any frame", () => {
    const gone = [moved(host, { isDeleted: true, x: 900 }), note];
    expect(settleNotes(gone)).toBe(gone);
    const framed = settleNotes([host, { ...note, frameId: "f1" }]);
    expect(framed[1].frameId).toBeNull();
  });

  it("follows a Fleet as it follows a terminal", () => {
    const fleet = node("fleet", "chef", { x: 0, y: 0 });
    const onFleet = noteOf("n2", fleet, { x: 656, y: 0 });
    expect(at(settleNotes([moved(fleet, { x: 40 }), onFleet]), "n2")).toEqual({ x: 696, y: 0 });
    expect(noteHostsOf([fleet, onFleet, note])).toEqual({ n2: "chef" });
  });
});

describe("noteChanges: what the canvas did, between gestures", () => {
  const host = node("terminal", "batman", { x: 0, y: 0 });
  const note = noteOf("n1", host, { x: 736, y: 0 });

  it("keeps the place of a note moved by hand: a new link", () => {
    const seen = new Map<string, Rect>();
    expect(noteChanges([host, note], seen).size).toBe(0);
    const relinks = noteChanges([host, moved(note, { x: 800, y: 120 })], seen);
    expect(relinks.get("n1")).toEqual({ of: "batman", x: "right", dx: 80, y: "top", dy: 120, byHand: true });
    const kept = settleNotes(relinkNotes([host, moved(note, { x: 800, y: 120 })], relinks));
    expect(at(kept, "n1")).toEqual({ x: 800, y: 120 });
  });

  it("leaves the link of a note whose host moved: the note goes back beside it", () => {
    const seen = new Map<string, Rect>();
    noteChanges([host, note], seen);
    expect(noteChanges([moved(host, { x: 300 }), note], seen).size).toBe(0);
    // Both dragged as one: the note is where its link puts it, nothing to change.
    expect(noteChanges([moved(host, { x: 400 }), moved(note, { x: 1136 })], seen).size).toBe(0);
  });

  it("keeps the place a note has when first seen (a scene loaded, a copy)", () => {
    const seen = new Map<string, Rect>();
    const off = moved(note, { x: 760, y: 40 });
    expect(noteChanges([host, off], seen).get("n1")).toMatchObject({ dx: 40, dy: 40 });
  });

  it("does not drift a stack of notes through minimize and expand", () => {
    const second = noteOf("n2", host, { x: 736, y: 216 });
    const seen = new Map<string, Rect>();
    noteChanges([host, note, second], seen);
    // Minimized: the watch settles the notes, then sees them where their links put them.
    let scene = settleNotes([moved(host, { width: 280, height: 68 }), note, second]);
    expect(noteChanges(scene, seen).size).toBe(0);
    noteChanges(scene, seen);
    scene = settleNotes([moved(scene[0], { width: 720, height: 440 }), scene[1], scene[2]]);
    expect(noteChanges(scene, seen).size).toBe(0);
    expect([at(scene, "n1"), at(scene, "n2")]).toEqual([
      { x: 736, y: 0 },
      { x: 736, y: 216 },
    ]);
  });
});

describe("the room a host takes with its notes", () => {
  it("is the box of the host and its notes, and where the host sits in it", () => {
    const host = node("terminal", "batman", { x: 100, y: 100 });
    const left = noteOf("n1", host, { x: -196, y: 100 });
    const right = noteOf("n2", host, { x: 836, y: 100 });
    expect(footprint(host, [])).toEqual({ rect: { x: 100, y: 100, width: 720, height: 440 }, offset: { x: 0, y: 0 } });
    // Measured where the host would stand: a layout moves the host, its notes keep their sides.
    expect(footprint({ ...host, x: 1000, y: 0 }, [left, right])).toEqual({ rect: { x: 704, y: 0, width: 1312, height: 440 }, offset: { x: 296, y: 0 } });
  });
});

describe("isNoteAway: a note no longer standing with its host", () => {
  const host = { x: 0, y: 0, width: 720, height: 440 };
  const note = (x: number, y: number) => ({ x, y, width: 280, height: 200 });

  it("is not away over its host, beside it, or up to AWAY_GAP from it", () => {
    for (const [x, y] of [[100, 100], [736, 0], [720 + AWAY_GAP, 0], [-280 - AWAY_GAP, 0], [0, 440 + AWAY_GAP], [0, -200 - AWAY_GAP], [840, 560]]) {
      expect(isNoteAway(note(x, y), host), `${x},${y}`).toBe(false);
    }
  });

  it("is away past AWAY_GAP, across or down", () => {
    for (const [x, y] of [[721 + AWAY_GAP, 0], [-281 - AWAY_GAP, 0], [0, 441 + AWAY_GAP], [0, -201 - AWAY_GAP], [736, 700]]) {
      expect(isNoteAway(note(x, y), host), `${x},${y}`).toBe(true);
    }
  });
});

describe("notesClearOfNodes: a note stays with its own host", () => {
  const host = node("terminal", "a", { x: 32, y: 48 });
  const others = (...spots: [number, number][]) => spots.map(([x, y], i) => node("terminal", `t${i}`, { x, y }));
  const overlap = (a: Rect, b: Rect) => Math.min(a.x + a.width, b.x + b.width) > Math.max(a.x, b.x) && Math.min(a.y + a.height, b.y + b.height) > Math.max(a.y, b.y);
  const get = (elements: readonly ExcalidrawElement[], id: string) => elements.find((e) => e.id === id)!;

  it("stays beside agent A when a terminal lands on its note, rather than moving right of agent B", () => {
    const b = node("terminal", "b", { x: 784, y: 48 });
    const out = notesClearOfNodes([host, b, noteOf("n1", host, { x: 768, y: 48 })]);
    const note = get(out, "n1");
    expect(isNoteAway(note, host)).toBe(false);
    expect([overlap(note, host), overlap(note, b)]).toEqual([false, false]);
    expect(noteLinkOf(note)).toEqual(linkFor("a", note, host));
    expect(settleNotes(out)).toBe(out);
    expect(notesClearOfNodes(out)).toBe(out);
  });

  it("still moves right of a node when that keeps it with its host", () => {
    const card = node("terminal", "card", { x: -528, y: 48, width: 280, height: 68 });
    const out = notesClearOfNodes([host, card, noteOf("n1", host, { x: -264, y: 48 })]);
    expect(at(out, "n1")).toEqual({ x: -232, y: 48 });
  });

  it("brings two notes of a host home to two places, not one on the other", () => {
    const b = node("terminal", "b", { x: 784, y: 48 });
    const out = notesClearOfNodes([host, b, noteOf("n1", host, { x: 768, y: 48 }), noteOf("n2", host, { x: 768, y: 264 })]);
    const [first, second] = [get(out, "n1"), get(out, "n2")];
    expect(overlap(first, second)).toBe(false);
    expect([isNoteAway(first, host), isNoteAway(second, host)]).toEqual([false, false]);
    expect(notesClearOfNodes(out)).toBe(out);
  });

  it("goes to the host's other side before covering it", () => {
    const around = others([784, -424], [784, 48], [784, 520], [32, -424], [32, 520]);
    const out = notesClearOfNodes([host, ...around, noteOf("n1", host, { x: 768, y: 48 })]);
    expect(at(out, "n1")).toEqual({ x: 32 - NOTE_GAP - 280, y: 48 });
  });

  it("stands over its own host when a packed group leaves no room beside it", () => {
    const around = others([-720, -424], [-720, 48], [-720, 520], [784, -424], [784, 48], [784, 520], [32, -424], [32, 520]);
    const out = notesClearOfNodes([host, ...around, noteOf("n1", host, { x: 768, y: 48 })]);
    const note = get(out, "n1");
    expect(isNoteAway(note, host)).toBe(false);
    expect(around.some((t) => overlap(note, t))).toBe(false);
    expect(overlap(note, host)).toBe(true);
    expect(notesClearOfNodes(out)).toBe(out);
  });
});

describe("copies, closing and groups", () => {
  it("puts a note copied with its terminal beside the terminal's copy", () => {
    const host = node("terminal", "batman", { x: 0, y: 0 });
    const copyHost = node("terminal", "batman-2", { x: 0, y: 600 });
    const copy = noteOf("n1-copy", host, { x: 736, y: 600 });
    const scene = remapCopiedNotes([host, copyHost, copy], new Map([["batman", "batman-2"]]), new Set(["n1-copy"]));
    expect(noteLinkOf(scene[2])).toEqual({ of: "batman-2", x: "right", dx: 16, y: "top", dy: 0 });
    // A note copied alone stays with its terminal.
    expect(remapCopiedNotes([host, copy], new Map(), new Set(["n1-copy"]))[1]).toBe(copy);
  });

  it("names every live note of the closing hosts, written or empty, and no other: they go with them", () => {
    const host = node("terminal", "batman");
    const first = noteOf("n1", host, { x: 736 });
    const second = noteOf("n2", host, { x: 736, y: 216 });
    const other = noteOf("n3", node("terminal", "cyborg"), { x: 0 });
    expect(notesLeavingWith([host, first, second, other], ["batman"])).toEqual(["n1", "n2"]);
    // One the user deleted already is not named: it is no part of the closing.
    expect(notesLeavingWith([host, { ...first, isDeleted: true }, second, other], ["batman"])).toEqual(["n2"]);
  });

  describe("a note that left with its host", () => {
    const host = node("terminal", "batman", { x: 100, y: 50 });
    const own = { ...noteOf("n1", host, { x: 836, y: 50 }), customData: { ...noteOf("n1", host, { x: 836, y: 50 }).customData, [AGENT_NOTE]: true } } as ExcalidrawElement;
    const user = noteOf("n2", host, { x: 836, y: 266 });
    const scene = [host, own, user];
    const left = withNotesLeft(scene, new Set(["n1", "n2"]));
    const closed = [{ ...host, isDeleted: true } as ExcalidrawElement, ...left.slice(1)];

    it("is deleted with a mark, its link and its agent's mark kept; the scene itself when none is named", () => {
      expect(left.slice(1).map((e) => [e.isDeleted, e.customData?.[LEFT_WITH_HOST]])).toEqual([[true, true], [true, true]]);
      expect(left[0]).toBe(host);
      expect(noteLinkOf(left[1])).toEqual(noteLinkOf(own));
      expect(left[1].customData?.[AGENT_NOTE]).toBe(true);
      expect(left[1].version).toBe(own.version + 1);
      expect(withNotesLeft(scene, new Set())).toBe(scene);
      // Marked once: a note already deleted keeps what it has.
      expect(withNotesLeft(left, new Set(["n1"]))).toBe(left);
    });

    it("stays gone while its host is gone", () => {
      expect(revivableNotes(closed)).toEqual([]);
      expect(withNotesRevived(closed)).toBe(closed);
    });

    it("comes back once its host stands again, beside it where its link puts it, the mark gone, its agent's mark kept", () => {
      const moved = { ...host, x: 500, y: 300 } as ExcalidrawElement;
      const back = withNotesRevived([moved, ...closed.slice(1)]);
      expect(back.slice(1).map((e) => e.isDeleted)).toEqual([false, false]);
      expect(at(back, "n1")).toEqual(noteSpotFor(noteLinkOf(own)!, moved));
      expect(at(back, "n1")).not.toEqual(at([own], "n1"));
      expect(back[1].customData?.[LEFT_WITH_HOST]).toBeUndefined();
      expect(back[1].customData?.[AGENT_NOTE]).toBe(true);
      expect(noteLinkOf(back[2])).toEqual(noteLinkOf(user));
      // Once: nothing left to bring back, the same array.
      expect(revivableNotes(back)).toEqual([]);
      expect(withNotesRevived(back)).toBe(back);
    });

    it("is never brought back when it was deleted on its own, whatever happens to its host", () => {
      const alone = [host, { ...user, isDeleted: true } as ExcalidrawElement];
      expect(revivableNotes(alone)).toEqual([]);
      expect(withNotesRevived(alone)).toBe(alone);
      // Marked by the host's close only: a note deleted before the close was never named, so it carries no mark.
      expect(withNotesLeft([host, ...alone.slice(1)], new Set(notesLeavingWith(alone, ["batman"])))[1].customData?.[LEFT_WITH_HOST]).toBeUndefined();
    });

    it("leaves the agent's own note gone when its host has a new one by now", () => {
      const fresh = noteOf("n9", host, { x: 836, y: 50 });
      const second = { ...fresh, customData: { ...fresh.customData, [AGENT_NOTE]: true } } as ExcalidrawElement;
      const back = withNotesRevived([host, ...closed.slice(1), second]);
      expect(back.find((e) => e.id === "n1")?.isDeleted).toBe(true);
      expect(back.find((e) => e.id === "n2")?.isDeleted).toBe(false);
    });
  });

  it("moves a note a terminal landed on back beside its own host, and keeps it there; a group's frame is no obstacle", () => {
    const host = { ...node("terminal", "batman", { x: 32, y: 48 }), frameId: "g1" } as ExcalidrawElement;
    const frame = createGroupFrame({ x: 0, y: 0, width: 784, height: 544 }, "Olympus", { role: "general", pantheon: "greek" }) as ExcalidrawElement;
    const note = noteOf("n1", host, { x: 768, y: 48 });
    expect(notesClearOfNodes([host, frame, note])).toEqual([host, frame, note]);
    // A new column: the group grows to the right and its new terminal lands on the note.
    const grown = { ...frame, width: 1536 } as ExcalidrawElement;
    const newcomer = { ...node("terminal", "cyborg", { x: 784, y: 48 }), frameId: "g1" } as ExcalidrawElement;
    const out = notesClearOfNodes([host, grown, newcomer, note]);
    // Over the host's column: right of the newcomer would leave the host behind.
    expect(at(out, "n1")).toEqual({ x: 768, y: -168 });
    expect(settleNotes(out)).toBe(out);
    expect(notesClearOfNodes(out)).toBe(out);
  });
});

describe("standsApart: a note left elsewhere, not one of its host's stack", () => {
  const card = { x: 0, y: 0, width: 720, height: 60 };
  const note = (x: number, y: number) => ({ x, y, width: 280, height: 200 });

  it("keeps a stack beside a terminal shrunk to a card with its host, step by step", () => {
    const first = note(736, 0);
    const second = note(736, 216);
    const third = note(736, 432);
    expect(isNoteAway(third, card)).toBe(true);
    expect(standsApart(second, card, [first, third])).toBe(false);
    expect(standsApart(third, card, [first, second])).toBe(false);
  });

  it("stands apart far from its host and from its host's other notes", () => {
    expect(standsApart(note(3000, 0), card, [note(736, 0)])).toBe(true);
    // Two notes dragged off together read as no stack of the host's.
    expect(standsApart(note(3000, 0), card, [note(3000, 216)])).toBe(true);
    expect(standsApart(note(736, 0), card, [])).toBe(false);
  });
});
