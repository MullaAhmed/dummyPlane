import { describe, expect, it } from "vitest";
import type { ExcalidrawArrowElement, ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { createNodeElement } from "@/canvas/nodeElement";
import { wirePaths } from "@/canvas/overlay/wirePaths";
import type { NodeRecord } from "@/store/nodes";
import { agentLinksOf, isDeciderWire, rejoinableWires, wireKindOf, withAgentLink, withDeciderWires } from "@/agents/wires";
import { deciderWiring } from "./roles";

/** A terminal node of the scene, with the id given. */
const terminal = (id: string, x: number) => ({ ...createNodeElement("terminal", { x, y: 0 }), id }) as unknown as ExcalidrawElement;

const record = (extra: Record<string, unknown>): NodeRecord =>
  ({ workspaceId: "w1", kind: "terminal", payload: { title: "", name: "", agent: "claude", cwd: "C:/w1", shell: "default", command: "", ...extra } }) as never;

const decider = terminal("decider", 1200);
const cyborg = terminal("cyborg", 0);
const raven = terminal("raven", 2400);
const scene = [decider, cyborg, raven];

const deciderWires = (elements: readonly ExcalidrawElement[]) => elements.filter((e) => !e.isDeleted && isDeciderWire(e)) as ExcalidrawArrowElement[];
const ends = (wire: ExcalidrawArrowElement) => [wire.startBinding?.elementId, wire.endBinding?.elementId];

describe("deciderWiring", () => {
  const nodes = { decider: record({ decider: true }), cyborg: record({ autonomous: true }), raven: record({}) };

  it("names the scene's Decider and the autonomous agents it answers for", () => {
    expect(deciderWiring(scene, nodes)).toEqual({ deciderId: "decider", agentIds: ["cyborg"] });
  });

  it("answers for nobody without a live Decider: a closed one's element is deleted", () => {
    expect(deciderWiring([{ ...decider, isDeleted: true }, cyborg, raven], nodes)).toEqual({ deciderId: null, agentIds: [] });
  });

  it("leaves out a plain shell, a Manager and a closed agent", () => {
    const more = { ...nodes, raven: record({ autonomous: true, agent: "shell" }), m: record({ autonomous: true, role: "manager" }), gone: record({ autonomous: true }) };
    const elements = [...scene, terminal("m", 3600), { ...terminal("gone", 4800), isDeleted: true }];
    expect(deciderWiring(elements, more).agentIds).toEqual(["cyborg"]);
  });
});

describe("withDeciderWires", () => {
  it("draws a dotted wire from the Decider to each agent it answers for", () => {
    const next = withDeciderWires(scene, "decider", ["cyborg", "raven"]);
    const wires = deciderWires(next);
    expect(wires.map(ends)).toEqual([
      ["decider", "cyborg"],
      ["decider", "raven"],
    ]);
    expect(wires.every((w) => w.strokeStyle === "dotted")).toBe(true);
    expect(wireKindOf(wires[0], new Map(next.map((e) => [e.id, e])))).toBe("decider");
    // Bound on both ends, so Excalidraw moves it with them.
    const cyborgNow = next.find((e) => e.id === "cyborg")!;
    expect(cyborgNow.boundElements?.map((b) => b.id)).toContain(wires[0].id);
  });

  it("is no agent link: neither end reaches the other over it", () => {
    const next = withDeciderWires(scene, "decider", ["cyborg"]);
    expect(agentLinksOf(next, "cyborg")).toEqual([]);
    expect(agentLinksOf(next, "decider")).toEqual([]);
  });

  it("changes nothing once the wires are as the nodes say", () => {
    const once = withDeciderWires(scene, "decider", ["cyborg"]);
    expect(withDeciderWires(once, "decider", ["cyborg"])).toBe(once);
    expect(withDeciderWires(scene, null, [])).toBe(scene);
  });

  it("takes away the wire of an agent switched off, and off its ends' lists", () => {
    const both = withDeciderWires(scene, "decider", ["cyborg", "raven"]);
    const ravenWire = deciderWires(both).find((w) => ends(w)[1] === "raven")!;
    const next = withDeciderWires(both, "decider", ["cyborg"]);
    expect(deciderWires(next).map(ends)).toEqual([["decider", "cyborg"]]);
    expect(next.find((e) => e.id === ravenWire.id)?.isDeleted).toBe(true);
    for (const id of ["decider", "raven"]) expect(next.find((e) => e.id === id)?.boundElements?.some((b) => b.id === ravenWire.id)).toBe(false);
  });

  it("takes them all away when no Decider is left", () => {
    const both = withDeciderWires(scene, "decider", ["cyborg", "raven"]);
    expect(deciderWires(withDeciderWires(both, null, []))).toEqual([]);
  });

  it("draws none over a wire that joins the two already", () => {
    const linked = withAgentLink(scene, "decider", "cyborg");
    expect(deciderWires(withDeciderWires(linked, "decider", ["cyborg"]))).toEqual([]);
  });

  it("lights only for a message between its two ends, and hangs no agent under the Decider", () => {
    const next = withDeciderWires(scene, "decider", ["cyborg"]);
    const [path] = wirePaths(next);
    expect(path).toMatchObject({ fleetId: "decider", targetId: "cyborg", talk: true });
  });

  it("is not joined again from a loose end: the nodes draw it anew", () => {
    const next = withDeciderWires(scene, "decider", ["cyborg"]);
    const [wire] = deciderWires(next);
    const loose = next.map((e) => (e.id === wire.id ? { ...e, endBinding: null } : e)) as ExcalidrawElement[];
    expect(rejoinableWires(loose)).toEqual([]);
  });
});
