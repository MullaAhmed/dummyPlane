// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { canvasStore, EMPTY_VIEW } from "@/canvas/canvasStore";
import type { SceneFrame } from "../groups";
import { readSource } from "@/theme/cssBlocks";
import { clearWirePulses, signalWire, WIRE_PULSE_MS } from "../wireActivity";
import { WireActivity } from "./WireActivity";
import { pathData, type WirePath } from "./wirePaths";

// Each light works out its path once per render: the count of their renders.
vi.mock("./wirePaths", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./wirePaths")>();
  return { ...actual, pathData: vi.fn(actual.pathData) };
});

vi.mock("@excalidraw/excalidraw", () => ({}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;

beforeEach(async () => {
  vi.useFakeTimers();
  clearWirePulses();
  canvasStore.setState({
    activeNode: null,
    view: { ...EMPTY_VIEW, zoom: 0.5, scrollX: 100, scrollY: -20 },
    frames: [{ id: "backend", group: { role: "backend" }, memberIds: ["batman"] }] as unknown as SceneFrame[],
    wires: [
      { id: "w1", fleetId: "chef", targetId: "backend", points: [{ x: 0, y: 0 }, { x: 50, y: 0 }, { x: 50, y: 80 }] },
      { id: "w2", fleetId: "chef", targetId: "shazam", points: [{ x: 0, y: 0 }, { x: 0, y: 300 }] },
    ],
  });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(<WireActivity />));
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  clearWirePulses();
  vi.useRealTimers();
});

it("mounts nothing while the wires are quiet", () => {
  expect(host.innerHTML).toBe("");
});

it("runs a light along the wire of a message, the way it goes, at the view's scale, then takes it away", async () => {
  await act(async () => signalWire("batman", "toFleet", "chef"));
  const svg = host.querySelector<SVGSVGElement>("[data-wire-activity]")!;
  expect(svg.getAttribute("class")).toContain("pointer-events-none");
  expect(svg.querySelector("g")!.getAttribute("transform")).toBe("scale(0.5) translate(100 -20)");
  const pulse = svg.querySelector<SVGGElement>("[data-wire]")!;
  expect([pulse.dataset.wire, pulse.dataset.direction]).toEqual(["w1", "toFleet"]);
  // From the group back to the fleet, round its corner like the wire.
  expect([...pulse.querySelectorAll("path")].map((p) => p.getAttribute("d"))).toEqual(Array(3).fill("M50 80 L50 16 Q50 0 34 0 L0 0"));
  // The light runs on the wire; the wire's own lit path is there for reduced motion, hidden otherwise.
  expect(pulse.querySelector(".dp-wire-glow")!.getAttribute("d")).toBe("M50 80 L50 16 Q50 0 34 0 L0 0");
  expect(pulse.querySelector(".dp-wire-packet")!.getAttribute("pathLength")).toBe("1");

  await act(async () => vi.advanceTimersByTime(WIRE_PULSE_MS));
  expect(host.innerHTML).toBe("");
});

it("lights only the wires that carry a message", async () => {
  await act(async () => signalWire("shazam", "toAgent"));
  expect([...host.querySelectorAll<SVGGElement>("[data-wire]")].map((g) => [g.dataset.wire, g.dataset.direction])).toEqual([["w2", "toAgent"]]);
  expect(host.querySelector("[data-wire] path")!.getAttribute("d")).toBe("M0 0 L0 300");
});

it("shows nothing for a message between agents and fleets no wire joins", async () => {
  await act(async () => signalWire("batman", "toAgent", "boss"));
  expect(host.innerHTML).toBe("");
});

it("runs the light at one speed, fades it on the house curve, and under reduced motion lights the wire for the message's length instead", () => {
  const css = readSource("index.css");
  const packet = /\.dp-wire-packet \{([^}]*)\}/.exec(css)![1];
  expect(packet).toMatch(/dp-wire-travel 1100ms linear both/);
  expect(packet).toMatch(/dp-wire-fade 1100ms var\(--dp-ease-out\) both/);
  // The travel moves the dash alone; the fade touches the opacity alone.
  expect(/@keyframes dp-wire-travel \{([\s\S]*?)\n\}/.exec(css)![1]).not.toMatch(/opacity/);
  expect(/@keyframes dp-wire-fade \{([\s\S]*?)\n\}/.exec(css)![1]).not.toMatch(/stroke-dashoffset/);
  expect(css).toMatch(/\.dp-wire-glow \{\s*display: none;\s*\}/);
  const reduce = css.slice(css.lastIndexOf("@media (prefers-reduced-motion: reduce)"));
  expect(reduce).toMatch(new RegExp(String.raw`\.dp-wire-glow \{[^}]*display: inline;[^}]*animation: dp-wire-glow ${WIRE_PULSE_MS}ms var\(--dp-ease-out\) both;`));
  expect(reduce).toMatch(/\.dp-wire-packet \{\s*display: none;\s*\}/);
  expect(/@keyframes dp-wire-glow \{([\s\S]*?)\n\}/.exec(css)![1]).not.toMatch(/transform|stroke-dashoffset/);
});

describe("the lines of the node the user is at", () => {
  const line = (id: string, fleetId: string, targetId: string, extra: Partial<WirePath> = {}): WirePath => ({ id, fleetId, targetId, points: [{ x: 0, y: 0 }, { x: 10, y: 0 }], ...extra });
  const lit = () => [...host.querySelectorAll<SVGPathElement>("[data-lit-wire]")].map((p) => [p.dataset.litWire, p.dataset.stroke]);
  const select = (...ids: string[]) => act(async () => canvasStore.setState((s) => ({ view: { ...s.view, selectedIds: ids } })));
  beforeEach(() =>
    act(async () =>
      canvasStore.setState({
        wires: [
          line("hulk-rogue", "hulk", "rogue"),
          line("hulk-storm", "hulk", "storm"),
          line("rogue-board", "rogue", "board", { hidden: true }),
          line("rogue-storm", "rogue", "storm", { talk: true, stroke: "dashed", hidden: true }),
          line("decider-rogue", "decider", "rogue", { talk: true, stroke: "dotted" }),
          line("storm-board", "storm", "board"),
        ],
      }),
    ),
  );

  it("are lit while it is selected, its own only: solid to who opened it, dashed to whom it talked to, dotted to its Decider", async () => {
    expect(lit()).toEqual([]);
    await select("rogue");
    expect(lit()).toEqual([["hulk-rogue", "solid"], ["rogue-storm", "dashed"], ["decider-rogue", "dotted"]]);
    await select("hulk");
    expect(lit()).toEqual([["hulk-rogue", "solid"], ["hulk-storm", "solid"]]);
    // Two at once name no one node.
    await select("hulk", "rogue");
    expect(lit()).toEqual([]);
    expect(host.innerHTML).toBe("");
  });

  it("are lit for the terminal the user types in, whatever is selected", async () => {
    await select("hulk");
    await act(async () => canvasStore.getState().setActiveNode("storm"));
    expect(lit().map(([id]) => id)).toEqual(["hulk-storm", "rogue-storm", "storm-board"]);
    await act(async () => canvasStore.getState().setActiveNode(null));
    expect(lit().map(([id]) => id)).toEqual(["hulk-rogue", "hulk-storm"]);
  });

  it("stay lit under a message's light, and a message over a wire that is not drawn shows its line for as long", async () => {
    await select("hulk");
    await act(async () => signalWire("storm", "toAgent", "rogue"));
    expect(lit()).toHaveLength(2);
    const pulse = host.querySelector<SVGGElement>('[data-wire="rogue-storm"]')!;
    expect(pulse.querySelector(".dp-wire-trail")!.getAttribute("data-stroke")).toBe("dashed");
    await act(async () => signalWire("rogue", "toAgent", "hulk"));
    expect(host.querySelector('[data-wire="hulk-rogue"] .dp-wire-trail')).toBeNull();
    await act(async () => vi.advanceTimersByTime(WIRE_PULSE_MS));
    expect(host.querySelector("[data-wire]")).toBeNull();
    expect(lit()).toHaveLength(2);
  });

  it("a message that names no sender runs down the lines drawn, not down one another line stands for", async () => {
    await act(async () => signalWire("board", "toAgent"));
    expect([...host.querySelectorAll<SVGGElement>("[data-wire]")].map((g) => g.dataset.wire)).toEqual(["storm-board"]);
  });
});

it("a pan or a zoom moves the lights' group and draws no light again; a new message does", async () => {
  await act(async () => signalWire("batman", "toFleet", "chef"));
  const drawn = () => vi.mocked(pathData).mock.calls.length;
  const once = drawn();
  expect(once).toBe(1);
  for (let frame = 1; frame <= 30; frame++) {
    await act(async () => canvasStore.setState((s) => ({ view: { ...s.view, scrollX: 100 - frame * 10, zoom: 0.5 + frame / 100 } })));
  }
  expect(drawn()).toBe(once);
  const svg = host.querySelector<SVGSVGElement>("[data-wire-activity]")!;
  expect(svg.querySelector("g")!.getAttribute("transform")).toBe("scale(0.8) translate(-200 -20)");
  await act(async () => signalWire("shazam", "toAgent", "chef"));
  expect(drawn()).toBeGreaterThan(once);
  expect(svg.querySelectorAll("[data-wire]")).toHaveLength(2);
});
