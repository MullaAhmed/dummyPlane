// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { mockIPC } from "@tauri-apps/api/mocks";
import { pendingUiRequest } from "@/commands/uiRequests";
import { agentsStore } from "@/agents/agentsStore";
import { arrangeAs } from "@/agents/arrangeAs";
import { launchAt } from "@/agents/quickActions";
import { arrangeLayoutStore } from "@/app/arrangeLayoutSetting";
import { nodesStore } from "@/store/nodes";
import { uiStore } from "@/store/ui";
import { workspacesStore } from "@/store/workspaces";
import { DIAL_RADIUS, DISC_RADIUS, HIT_RADIUS, LABEL_H, slotPosition } from "./gesture";
import { dialPath, wedgePath } from "./wedge";
import { RINGS } from "./rings";
import { openArc } from "./arc";
import { reviewStore } from "@/review/reviewStore";
import { readSource } from "@/theme/cssBlocks";
import { openRadial, radialStore, updateRadial } from "./radialState";
import { RadialMenu } from "./RadialMenu";
import { menuLayoutStore } from "@/menus/menuLayout";

vi.mock("@excalidraw/excalidraw", () => ({}));
vi.mock("@/agents/arrangeAs", () => ({ arrangeAs: vi.fn() }));
vi.mock("@/agents/quickActions", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/agents/quickActions")>()),
  launchAt: vi.fn(),
}));
vi.mock("@/nodes/terminal/registry", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/nodes/terminal/registry")>()),
  terminalSelection: vi.fn(() => ""),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
/** What the machine answers a look for its agents: null, the look fails. */
let found: { id: string; available: boolean }[] | null = [{ id: "claude", available: true }];
/** The looks made. */
let looks = 0;

beforeAll(async () => {
  mockIPC((cmd) => {
    if (cmd === "list_agents") {
      looks++;
      if (!found) throw new Error("the PATH could not be read");
      return found;
    }
    if (cmd === "list_shells") return [];
  });
  await nodesStore.getState().create("batman", {
    workspaceId: "w1",
    kind: "terminal",
    payload: { title: "Batman", name: "Batman", agent: "claude", cwd: "C:/code", shell: "default", command: "" },
  });
});
beforeEach(async () => {
  radialStore.setState({ ring: null });
  workspacesStore.setState({ activeId: "w1" } as never);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(<RadialMenu />));
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

const open = () =>
  act(async () =>
    openRadial({
      kind: "terminal",
      client: { x: 300, y: 300 },
      center: { x: 300, y: 300 },
      context: { project: true, workspaceId: "w1", terminalCount: 1, terminalId: "batman", at: { x: 300, y: 300 } },
      pressed: false,
      sliding: false,
      hovered: null,
    }),
  );
const buttons = () => [...document.querySelectorAll<HTMLButtonElement>("[data-radial-slot]")];
const hub = () => document.querySelector<HTMLButtonElement>("[data-radial-hub]")!;
const hit = () => document.querySelector<HTMLElement>("[data-radial-hit]")!;
/** Where a wedge's glyph and name are centered, from the ring's center: the wedge covers the dial's box, its label placed in it. */
const centreOf = (button: HTMLButtonElement) => {
  const label = button.querySelector<HTMLElement>("[data-radial-label]")!;
  return { x: parseFloat(label.style.left) + parseFloat(label.style.width) / 2 - DIAL_RADIUS, y: parseFloat(label.style.top) + LABEL_H / 2 - DIAL_RADIUS };
};
/** The edge a wedge draws along its outline. */
const edgeOf = (button: HTMLButtonElement) => button.querySelector("[data-radial-edge]")!.getAttribute("class")!.split(/\s+/);
const pointer = (target: Element, type: string, x: number, y: number) =>
  act(async () => {
    target.dispatchEvent(new PointerEvent(type, { clientX: x, clientY: y, button: 0, bubbles: true, cancelable: true }));
  });

it("draws the wheel around the click, a wedge per command clockwise from the top", async () => {
  await open();
  expect(buttons().map((b) => b.getAttribute("aria-label"))).toEqual(["Review changes", "Paste", "Rename", "Restart", "Close", "Quick note", "Pause", "More"]);
  expect(buttons().map((b, slot) => JSON.stringify(centreOf(b)) === JSON.stringify(slotPosition(slot, 8)))).toEqual(Array(8).fill(true));
  // Each wedge covers the dial's box and draws its own outline in it.
  expect(buttons().every((b) => b.style.width === `${2 * DIAL_RADIUS}px` && b.style.left === `${-DIAL_RADIUS}px`)).toBe(true);
  expect(buttons().every((b) => b.querySelector("[data-radial-edge]")!.getAttribute("d")!.startsWith("M"))).toBe(true);
  expect(document.querySelector<HTMLElement>("[data-radial]")!.style.left).toBe("300px");
});

it("names each wedge under its icon in a word or two; the full name stays the button's", async () => {
  await open();
  expect(buttons().map((b) => b.textContent)).toEqual(["Review", "Paste", "Rename", "Restart", "Close", "Note", "Pause", "More"]);
  expect(buttons()[5].getAttribute("aria-label")).toBe("Quick note");
});

it("shows the close button in the hub, then the full name of the wedge pointed at", async () => {
  await open();
  expect(hub().textContent).toBe("");
  expect(hub().querySelector("svg")).not.toBeNull();
  await act(async () => updateRadial({ hovered: 3 }));
  expect(hub().textContent).toBe("Restart");
  // Its own name does not change: a click there still closes the menu.
  expect(hub().getAttribute("aria-label")).toBe("Close the menu");
});

it("greys what cannot run; the hub tells the name and why; a click on it does nothing", async () => {
  await open();
  // Copy, first in More: nothing is selected in the terminal.
  await act(async () => openArc({ from: { slot: 7 } }));
  const copy = document.querySelector<HTMLButtonElement>("[data-radial-item]")!;
  expect([copy.getAttribute("aria-disabled"), copy.getAttribute("aria-description")]).toEqual(["true", "nothing selected"]);
  await act(async () => updateRadial({ item: 0 }));
  expect([...hub().querySelectorAll("span span")].map((s) => s.textContent)).toEqual(["Copy", "Nothing selected"]);
  // Pointed at, it never takes the veil of a wedge that runs.
  expect(copy.getAttribute("data-state")).toBe("held");
  await act(async () => copy.click());
  expect(radialStore.getState().ring).not.toBeNull();
});

// F-50: reached by the keyboard (a chip's focus, as the arrows give it), a greyed chip says why in the hub as a pointed one does.
it("tells the hub's reason for a greyed chip reached by the keyboard, and keeps it in the chip's description", async () => {
  await open();
  const pause = buttons()[6];
  expect(pause.getAttribute("aria-label")).toBe("Pause");
  expect([pause.getAttribute("aria-disabled"), pause.getAttribute("aria-description")]).toEqual(["true", "not running"]);
  await act(async () => pause.focus());
  expect(radialStore.getState().ring!.hovered).toBe(6);
  expect([...hub().querySelectorAll("span span")].map((s) => s.textContent)).toEqual(["Pause", "Not running"]);
  // Its way back: off it, the hub is the close button again.
  await act(async () => pause.blur());
  expect(hub().textContent).toBe("");
});

it("points with the mouse by the pointer's place on the wheel, not by the element under it", async () => {
  await open();
  await pointer(hit(), "pointermove", 300 + 100, 300);
  expect(radialStore.getState().ring!.hovered).toBe(2);
  expect(buttons()[2].getAttribute("data-state")).toBe("lit");
  // A gap and the slack past the rim belong to the wedge whose share they are in; the hub to none.
  await pointer(hit(), "pointermove", 300 + 43, 300 - 100);
  expect(radialStore.getState().ring!.hovered).toBe(1);
  await pointer(hit(), "pointermove", 300, 300 + 150);
  expect(radialStore.getState().ring!.hovered).toBe(4);
  await pointer(hub(), "pointermove", 300 + 10, 300);
  expect(radialStore.getState().ring!.hovered).toBeNull();
  await pointer(hit(), "pointermove", 300 - 100, 300);
  await act(async () => {
    hit().dispatchEvent(new PointerEvent("pointerout", { bubbles: true, relatedTarget: document.body }));
  });
  expect(radialStore.getState().ring!.hovered).toBeNull();
});

it("leaves the pointing to the slide while the right button is held", async () => {
  await open();
  await act(async () => updateRadial({ pressed: true, hovered: 5 }));
  await pointer(hit(), "pointermove", 300 + 100, 300);
  expect(radialStore.getState().ring!.hovered).toBe(5);
});

it("runs the wedge a click on the wheel points at, a gap included; the hub closes", async () => {
  await open();
  // In the gap between « Rename » and « Restart », on Rename's side of it.
  const angle = (22 * Math.PI) / 180;
  await pointer(hit(), "click", 300 + 100 * Math.cos(angle), 300 + 100 * Math.sin(angle));
  expect(radialStore.getState().ring).toBeNull();
  await act(async () => {
    await new Promise((resolve) => requestAnimationFrame(resolve));
  });
  expect(pendingUiRequest()).toEqual({ kind: "renameTerminal", id: "batman" });
  await open();
  await act(async () => hub().click());
  expect(radialStore.getState().ring).toBeNull();
});

it("catches the pointer in a circle, so a click in the corners of its box falls through and closes the ring", async () => {
  await open();
  expect(document.querySelector("[data-radial]")!.className).toContain("pointer-events-none");
  expect(buttons().every((b) => b.className.includes("pointer-events-none"))).toBe(true);
  expect([hit().style.clipPath, hit().style.width]).toEqual(["circle(50%)", `${2 * HIT_RADIUS}px`]);
});

it("closes, then runs the chosen function on the next frame (« Rename » opens the header's name editor)", async () => {
  await open();
  await act(async () => buttons()[2].click());
  expect(radialStore.getState().ring).toBeNull();
  await act(async () => {
    await new Promise((resolve) => requestAnimationFrame(resolve));
  });
  expect(pendingUiRequest()).toEqual({ kind: "renameTerminal", id: "batman" });
});

it("leaves the keyboard where it was: a press on its buttons or the wheel never takes it (final review)", async () => {
  await open();
  for (const button of [...buttons(), hub(), hit()]) {
    const press = new PointerEvent("pointerdown", { bubbles: true, cancelable: true });
    button.dispatchEvent(press);
    expect(press.defaultPrevented, button.getAttribute("aria-label") ?? "hit").toBe(true);
  }
});

it("points at a wedge the keyboard focuses, and at none when it leaves", async () => {
  await open();
  await act(async () => buttons()[3].focus());
  expect(radialStore.getState().ring!.hovered).toBe(3);
  await act(async () => hub().focus());
  expect(radialStore.getState().ring!.hovered).toBeNull();
});

it("closes on its ×, and when the workspace changes or a dialog opens", async () => {
  await open();
  await act(async () => hub().click());
  expect(radialStore.getState().ring).toBeNull();
  await open();
  await act(async () => workspacesStore.setState({ activeId: "w2" } as never));
  expect(radialStore.getState().ring).toBeNull();
  await open();
  await act(async () => uiStore.getState().setClosing({ agents: ["batman"], remove: ["batman"] }));
  expect(radialStore.getState().ring).toBeNull();
  uiStore.getState().setClosing(null);
});

it("stands and points at once, and moves its wedges with no easing while the keyboard turns it; the pointer brings the easing back", async () => {
  await open();
  const wheel = () => document.querySelector<HTMLElement>("[data-radial]")!;
  // The box and its hit circle never move: only what is drawn springs open, the dial and the hub.
  expect(wheel().className).not.toMatch(/dp-radial-in|dp-dial-in|animate/);
  expect(hit().className).not.toMatch(/dp-dial-in|animate/);
  expect([...wheel().querySelectorAll(".dp-dial-in")]).toEqual([document.querySelector("[data-radial-dial]"), hub()]);
  expect(wheel().hasAttribute("data-keyboard")).toBe(false);
  await act(async () => buttons()[2].focus());
  expect(wheel().hasAttribute("data-keyboard")).toBe(true);
  for (const button of buttons()) expect(button.className).toContain("[[data-keyboard]_&]:transition-none");
  await pointer(hit(), "pointermove", 300 + 100, 300);
  expect(wheel().hasAttribute("data-keyboard")).toBe(false);
});

it("lets go of a press the window lost: no wedge stays sunk", async () => {
  await open();
  // « Rename », at the right: one that runs (Copy, at the top, has nothing to copy).
  await pointer(hit(), "pointermove", 300 + 100, 300);
  await pointer(hit(), "pointerdown", 300 + 100, 300);
  const sunk = () => buttons().filter((b) => b.hasAttribute("data-pressed"));
  expect(sunk()).toHaveLength(1);
  await act(async () => window.dispatchEvent(new Event("blur")));
  expect(sunk()).toHaveLength(0);
});


/** A point at `radius` from the ring's center (300, 300), in direction `angle` (radians, 0 at the right, clockwise). */
const toward = (angle: number, radius: number) => ({ x: 300 + radius * Math.cos(angle), y: 300 + radius * Math.sin(angle) });
/** Place `place` of a dial of `count`, clockwise from the top. */
const placeOf = (place: number, count: number, radius = 100) => toward(((-90 + (place * 360) / count) * Math.PI) / 180, radius);
const items = () => [...document.querySelectorAll<HTMLButtonElement>("[data-radial-item]")];
const arcOf = () => radialStore.getState().ring!.arc!;
const level = () => document.querySelector<HTMLElement>("[data-radial-arc]");
const more = () => document.querySelector<HTMLButtonElement>("[data-radial-more]")!;
const nextFrame = () => act(async () => void (await new Promise((resolve) => requestAnimationFrame(resolve))));
/** More, the terminal ring's last wedge: ↖. */
const MORE = placeOf(7, 8);

/**
 * The terminal ring with "Add to a chat" hidden: More's other five entries, which put Arrange in More's own place. What
 * happens under a pointer that has not moved is tested on that.
 */
const fiveInMore = () =>
  menuLayoutStore.setState({
    layouts: {
      "ring.terminal": {
        ring: ["terminal.review", "terminal.paste", "terminal.rename", "terminal.relaunch", "terminal.close", "terminal.note", "terminal.pauseResume"],
        more: ["terminal.copy", "terminal.stop", "terminal.duplicate", "terminal.leaveGroup", "terminal.arrange"],
        hidden: ["terminal.addToChat"],
      },
    },
  } as never);

describe("the More level", () => {
  beforeEach(fiveInMore);
  afterEach(() => {
    vi.useRealTimers();
    menuLayoutStore.setState({ layouts: {} });
  });

  it("opens at once on a click on More, its entries in the ring's places and the ring's wedges gone", async () => {
    await open();
    expect(more().getAttribute("aria-expanded")).toBe("false");
    await pointer(hit(), "click", MORE.x, MORE.y);
    expect(radialStore.getState().ring).not.toBeNull();
    expect(items().map((b) => b.getAttribute("aria-label"))).toEqual(["Copy", "Stop the process", "Duplicate", "Leave the group", "Arrange"]);
    expect(items().map((b) => b.textContent)).toEqual(["Copy", "Stop", "Duplicate", "Leave group", "Arrange"]);
    expect(buttons()).toHaveLength(0);
    expect(level()!.getAttribute("role")).toBe("group");
    expect(level()!.getAttribute("aria-label")).toBe("More");
  });

  it("draws its entries as wedges in the ring's places, evenly round the same dial", async () => {
    await open();
    await pointer(hit(), "click", MORE.x, MORE.y);
    expect(items().map((b, i) => JSON.stringify(centreOf(b)) === JSON.stringify(slotPosition(i, 5)))).toEqual(Array(5).fill(true));
  });

  it("makes the hub Back: '‹ More' at rest, the chip's name and the level's under a pointed one", async () => {
    await open();
    await pointer(hit(), "click", MORE.x, MORE.y);
    expect(hub().getAttribute("aria-label")).toBe("Back to the menu");
    expect(hub().textContent).toBe("‹ More");
    // Its places lie under the pointer, unarmed: nothing is pointed at until it has moved.
    expect(radialStore.getState().ring!.arc!.under).toEqual(MORE);
    await pointer(hit(), "pointermove", MORE.x + 2, MORE.y);
    expect(radialStore.getState().ring!.item ?? null).toBeNull();
    const third = placeOf(2, 5);
    await pointer(hit(), "pointermove", third.x, third.y);
    expect(radialStore.getState().ring!.item).toBe(2);
    expect([...hub().querySelectorAll("span span")].map((s) => s.textContent)).toEqual(["Duplicate", "More"]);
    expect(items()[2].getAttribute("data-state")).toBe("lit");
    // A greyed one says why, never the level's name in its place.
    const copy = placeOf(0, 5);
    await pointer(hit(), "pointermove", copy.x, copy.y);
    expect([...hub().querySelectorAll("span span")].map((s) => s.textContent)).toEqual(["Copy", "Nothing selected"]);
  });

  it("goes back to the ring on the hub, the ring staying open with More still there", async () => {
    await open();
    await pointer(hit(), "click", MORE.x, MORE.y);
    await act(async () => hub().click());
    expect(radialStore.getState().ring).toMatchObject({ arc: null, item: null });
    expect(buttons()).toHaveLength(8);
    expect(hub().getAttribute("aria-label")).toBe("Close the menu");
    await act(async () => hub().click());
    expect(radialStore.getState().ring).toBeNull();
  });

  it("never opens by hover, however long the pointer rests on More", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    await open();
    await pointer(hit(), "pointermove", MORE.x, MORE.y);
    expect(radialStore.getState().ring!.hovered).toBe(7);
    await act(async () => vi.advanceTimersByTime(2000));
    expect(radialStore.getState().ring!.arc ?? null).toBeNull();
    expect(items()).toHaveLength(0);
  });

  it("goes back on a click on the hub and no farther on a double click: a second click never closes the ring from the step back", async () => {
    await open();
    await pointer(hit(), "click", MORE.x, MORE.y);
    await act(async () => hub().dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 })));
    expect(radialStore.getState().ring!.arc).toBeNull();
    await act(async () => hub().dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 2 })));
    expect(radialStore.getState().ring).not.toBeNull();
    // A deliberate close from the ring's own hub still works.
    await act(async () => hub().dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 })));
    expect(radialStore.getState().ring).toBeNull();
  });

  it("stays open when the pointer leaves the wheel", async () => {
    await open();
    await pointer(hit(), "click", MORE.x, MORE.y);
    await act(async () => {
      document.querySelector("[data-radial]")!.dispatchEvent(new PointerEvent("pointerout", { bubbles: true, relatedTarget: document.body }));
    });
    expect(radialStore.getState().ring!.arc).not.toBeNull();
  });

  it("runs the entry a click in the level points at, once the menu has gone; a greyed one does nothing", async () => {
    await open();
    await pointer(hit(), "click", MORE.x, MORE.y);
    // The click that opened it, and one at once: nothing is chosen under the pointer. « Copy », first in More: nothing is selected.
    const first = placeOf(0, 5);
    await pointer(hit(), "pointermove", first.x, first.y);
    await pointer(hit(), "click", first.x, first.y);
    expect(radialStore.getState().ring).not.toBeNull();
    const duplicate = placeOf(2, 5, 120);
    await pointer(hit(), "pointermove", duplicate.x, duplicate.y);
    await pointer(hit(), "click", duplicate.x, duplicate.y);
    expect(radialStore.getState().ring).toBeNull();
    await nextFrame();
    // Review, the ring's own top wedge, runs on a click as well.
    await open();
    await pointer(hit(), "click", 300, 300 - 100);
    expect(radialStore.getState().ring).toBeNull();
    await nextFrame();
    expect(reviewStore.getState().nodeId).toBe("batman");
  });

  it("points at a chip the keyboard focuses, and is there at once from the keyboard, a fade alone when motion is reduced", async () => {
    await open();
    await pointer(hit(), "click", MORE.x, MORE.y);
    expect(level()!.className).toContain("motion-reduce:[--tw-enter-scale:1]");
    // The group scales and fades as one; the disc of glass stands beside it, never inside (a fade above it would stop its blur).
    expect(level()!.className).toContain("zoom-in-95");
    expect(level()!.className).toContain("fade-in-0");
    expect(level()!.querySelector("[data-radial-disc]")).toBeNull();
    expect(level()!.hasAttribute("data-instant")).toBe(false);
    await act(async () => items()[3].focus());
    expect([radialStore.getState().ring!.item, radialStore.getState().ring!.keyboard]).toEqual([3, true]);
    // Opened by the pointer, it stays as it opened: no second entrance.
    expect(level()!.hasAttribute("data-instant")).toBe(false);
    // Armed by the keyboard: the chip under the pointer is no longer held back.
    expect(arcOf().under ?? null).toBeNull();
  });

  it("is there at once when the keyboard opens it, and stays unanimated once the pointer moves", async () => {
    await open();
    await act(async () => {
      updateRadial({ hovered: 7, keyboard: true });
      openArc({ keyboard: true });
    });
    expect(level()!.hasAttribute("data-instant")).toBe(true);
    expect(radialStore.getState().ring!.item).toBe(0);
    const second = placeOf(1, 5);
    await pointer(hit(), "pointermove", second.x, second.y);
    expect(radialStore.getState().ring!.keyboard).toBe(false);
    expect(level()!.hasAttribute("data-instant")).toBe(true);
  });
});

describe("the levels of Arrange and Other agent", () => {
  /** The canvas ring: Arrange ↙ (5), Other agent ← (6). */
  const ARRANGE = placeOf(5, 8);
  const OTHER = placeOf(6, 8);
  const openCanvas = () =>
    act(async () =>
      openRadial({
        kind: "canvas",
        client: { x: 300, y: 300 },
        center: { x: 300, y: 300 },
        context: { project: true, workspaceId: "w1", terminalCount: 1, terminalId: null, at: { x: 40, y: 60 } },
        pressed: false,
        sliding: false,
        hovered: null,
      }),
    );
  const LAYOUTS = ["Grid", "One row", "One column", "2 columns", "3 columns", "4 columns", "Tree"];
  beforeEach(() => {
    vi.mocked(arrangeAs).mockClear();
    vi.mocked(launchAt).mockClear();
    found = [{ id: "claude", available: true }];
    agentsStore.setState({ agents: found, loaded: true } as never);
  });
  afterEach(() => {
    vi.useRealTimers();
    arrangeLayoutStore.setState({ layout: "grid" });
  });

  it("opens the canvas ring's Arrange as a level of the seven layouts, the saved one marked, drawn as the ring is", async () => {
    arrangeLayoutStore.setState({ layout: "tree" });
    await openCanvas();
    const arrange = buttons()[5];
    expect([arrange.getAttribute("aria-label"), arrange.getAttribute("aria-expanded")]).toEqual(["Arrange", "false"]);
    await pointer(hit(), "click", ARRANGE.x, ARRANGE.y);
    expect(radialStore.getState().ring).toMatchObject({ hovered: 5 });
    expect(level()!.getAttribute("aria-label")).toBe("Arrange");
    expect(items().map((b) => b.getAttribute("aria-label"))).toEqual(LAYOUTS);
    expect(items().map((b) => b.textContent)).toEqual(LAYOUTS);
    expect(items().map((b, i) => JSON.stringify(centreOf(b)) === JSON.stringify(slotPosition(i, 7)))).toEqual(Array(7).fill(true));
    // The saved layout: a tick by its icon, as its list has, and the hub and assistive technology say so.
    expect(items().map((b) => b.querySelector("[data-radial-marked]") !== null)).toEqual([false, false, false, false, false, false, true]);
    expect(items()[6].getAttribute("aria-description")).toBe("the saved layout");
    const tree = placeOf(6, 7);
    await pointer(hit(), "pointermove", tree.x, tree.y);
    expect(hub().textContent).toBe("TreeThe saved layout");
    // Nothing was arranged while it opened.
    expect(arrangeAs).not.toHaveBeenCalled();
  });

  it("arranges in the layout a click picks, once the menu has gone", async () => {
    await openCanvas();
    await pointer(hit(), "click", ARRANGE.x, ARRANGE.y);
    const columns = placeOf(4, 7);
    await pointer(hit(), "pointermove", columns.x, columns.y);
    await pointer(hit(), "click", columns.x, columns.y);
    expect(radialStore.getState().ring).toBeNull();
    await nextFrame();
    expect(arrangeAs).toHaveBeenCalledTimes(1);
    expect(arrangeAs).toHaveBeenLastCalledWith("w1", { kind: "scene", only: [] }, "columns-3");
  });

  it("chooses nothing for a double click on Arrange: the layout that came under the pointer waits for it to move", async () => {
    await openCanvas();
    await pointer(hit(), "click", ARRANGE.x, ARRANGE.y);
    // The second click, at once, lands on « 3 columns », unlit.
    await pointer(hit(), "click", ARRANGE.x + 2, ARRANGE.y);
    await nextFrame();
    expect([radialStore.getState().ring === null, vi.mocked(arrangeAs).mock.calls.length]).toEqual([false, 0]);
    expect(radialStore.getState().ring!.item ?? null).toBeNull();
    // Moved on, it lights, and a click picks it.
    const row = placeOf(1, 7);
    await pointer(hit(), "pointermove", row.x, row.y);
    expect(radialStore.getState().ring!.item).toBe(1);
    await pointer(hit(), "click", row.x, row.y);
    await nextFrame();
    expect(arrangeAs).toHaveBeenLastCalledWith("w1", { kind: "scene", only: [] }, "row");
  });

  it("opens Other agent as a level of the agents found, the default one marked, and starts the one picked at the ring's press", async () => {
    found = [
      { id: "claude", available: true },
      { id: "codex", available: true },
      { id: "gemini", available: true },
      { id: "aider", available: false },
      { id: "shell", available: true },
      { id: "custom", available: true },
    ];
    agentsStore.setState({ agents: found, loaded: true } as never);
    await openCanvas();
    await pointer(hit(), "click", OTHER.x, OTHER.y);
    expect(items().map((b) => b.getAttribute("aria-label"))).toEqual(["Claude", "Codex", "Gemini", "Custom"]);
    expect(items().map((b) => b.querySelector("[data-radial-marked]") !== null)).toEqual([true, false, false, false]);
    // The list's word under Gemini, whose deletes nothing guards.
    expect(items()[2].getAttribute("aria-description")).toMatch(/^Not guarded/);
    const codex = placeOf(1, 4);
    await pointer(hit(), "pointermove", codex.x, codex.y);
    await pointer(hit(), "click", codex.x, codex.y);
    await nextFrame();
    expect(launchAt).toHaveBeenCalledTimes(1);
    expect(launchAt).toHaveBeenLastCalledWith("codex", { x: 40, y: 60 });
  });

  it("draws a chip whose level holds one entry as a plain chip: no aria-expanded, and a click runs the entry", async () => {
    const run = vi.fn();
    vi.spyOn(RINGS.canvas[5]!, "arc").mockReturnValue([{ command: { id: "solo", label: "Solo", section: "", keywords: [], available: () => true, run }, short: () => "Solo", icon: RINGS.canvas[0]!.icon }]);
    await openCanvas();
    expect(buttons()[5].getAttribute("aria-expanded")).toBeNull();
    await pointer(hit(), "click", ARRANGE.x, ARRANGE.y);
    expect(radialStore.getState().ring).toBeNull();
    await nextFrame();
    expect(run).toHaveBeenCalledTimes(1);
    vi.restoreAllMocks();
  });

  it("waits for the first look at the machine's agents before opening Other agent's level, never saying none were found meanwhile", async () => {
    agentsStore.setState({ agents: [], loaded: false } as never);
    found = [
      { id: "claude", available: true },
      { id: "codex", available: true },
    ];
    await openCanvas();
    // Its level is not final until the look is over: the chip is not greyed, nor does it run a lone entry.
    expect(buttons()[6].getAttribute("aria-disabled")).toBe("false");
    await pointer(hit(), "click", OTHER.x, OTHER.y);
    await act(async () => {
      for (let i = 0; i < 5; i++) await Promise.resolve();
    });
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
    expect(items().map((b) => b.getAttribute("aria-label"))).toEqual(["Claude", "Codex"]);
  });

  it("opens Other agent's level all the same when the first look fails, saying no agent was found, and looks no more", async () => {
    agentsStore.setState({ agents: [], loaded: false } as never);
    found = null;
    looks = 0;
    await openCanvas();
    await pointer(hit(), "click", OTHER.x, OTHER.y);
    for (let i = 0; i < 3; i++) await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
    // What it lists is not final while a look is awaited: the one entry it holds is shown, not run.
    expect(items().map((b) => [b.getAttribute("aria-label"), b.getAttribute("aria-disabled")])).toEqual([["No agent found", "true"]]);
    expect(looks).toBe(1);
  });

  describe("a terminal's More, then its Arrange", () => {
    beforeEach(fiveInMore);
    afterEach(() => menuLayoutStore.setState({ layouts: {} }));
    it("opens the layouts in the place of More's level; the hub goes back one step at a time", async () => {
      await open();
      await pointer(hit(), "click", MORE.x, MORE.y);
      const arrangeAt = placeOf(4, 5);
      await pointer(hit(), "pointermove", arrangeAt.x, arrangeAt.y);
      await pointer(hit(), "click", arrangeAt.x, arrangeAt.y);
      expect(level()!.getAttribute("aria-label")).toBe("Arrange");
      expect(items().map((b) => b.getAttribute("aria-label"))).toEqual(LAYOUTS);
      expect(arcOf().parent).toMatchObject({ item: 4 });
      // More stays the ring's wedge pointed at, its level taken over; the hub names the level it goes back to.
      expect(radialStore.getState().ring!.hovered).toBe(7);
      expect(hub().getAttribute("aria-label")).toBe("Back to More");
      await act(async () => hub().click());
      expect(level()!.getAttribute("aria-label")).toBe("More");
      expect(arcOf().parent ?? null).toBeNull();
      expect(items()).toHaveLength(5);
      await act(async () => hub().click());
      expect(radialStore.getState().ring!.arc).toBeNull();
      expect(buttons()).toHaveLength(8);
    });
  });
});

describe("a paged level", () => {
  afterEach(() => vi.restoreAllMocks());

  it("draws seven entries and 'More (n)' in the ring's last place; a short page leaves its places empty; the hub says More (n) and the level", async () => {
    const nine = Array.from({ length: 9 }, (_, i) => ({ command: { id: `p${i}`, label: `Agent ${i}`, section: "", keywords: [], available: () => true, run: () => undefined }, short: () => `A${i}`, icon: RINGS.canvas[0]!.icon }));
    vi.spyOn(RINGS.canvas[5]!, "arc").mockReturnValue(nine);
    await act(async () =>
      openRadial({
        kind: "canvas",
        client: { x: 300, y: 300 },
        center: { x: 300, y: 300 },
        context: { project: true, workspaceId: "w1", terminalCount: 1, terminalId: null, at: { x: 40, y: 60 } },
        pressed: false,
        sliding: false,
        hovered: null,
      }),
    );
    const arrange = placeOf(5, 8);
    await pointer(hit(), "click", arrange.x, arrange.y);
    expect(items().map((b) => b.textContent)).toEqual(["A0", "A1", "A2", "A3", "A4", "A5", "A6", "More (2)"]);
    expect(items().map((b, i) => JSON.stringify(centreOf(b)) === JSON.stringify(slotPosition(i, 8)))).toEqual(Array(8).fill(true));
    const turn = placeOf(7, 8);
    await pointer(hit(), "pointermove", turn.x, turn.y);
    expect([...hub().querySelectorAll("span span")].map((s) => s.textContent)).toEqual(["More (2)", "Arrange"]);
    await pointer(hit(), "click", turn.x, turn.y);
    expect(items().map((b) => b.textContent)).toEqual(["A7", "A8", "More (7)"]);
    expect(items().map((b) => b.getAttribute("data-radial-item"))).toEqual(["0", "1", "7"]);
    // An empty place points at nothing, and a click there leaves the ring and the page as they are.
    const empty = placeOf(4, 8);
    await pointer(hit(), "pointermove", empty.x, empty.y);
    expect(radialStore.getState().ring!.item ?? null).toBeNull();
    await pointer(hit(), "click", empty.x, empty.y);
    expect([radialStore.getState().ring!.arc!.page, radialStore.getState().ring !== null]).toEqual([1, true]);
  });
});

describe("the dial and its wedges", () => {
  const states = (button: HTMLButtonElement) => button.className.split(/\s+/);

  it("draws the wedges in one dial at the ring's center, each over the dial's box, its edge along its outline; the hub its own step", async () => {
    await open();
    const dial = document.querySelector<HTMLElement>("[data-radial-dial]")!;
    expect(dial.className).toContain("dp-dial");
    expect(dial.querySelectorAll("[data-radial-slot]")).toHaveLength(8);
    expect([buttons()[0].style.width, buttons()[0].style.height, buttons()[0].style.top]).toEqual([`${2 * DIAL_RADIUS}px`, `${2 * DIAL_RADIUS}px`, `${-DIAL_RADIUS}px`]);
    expect(buttons().every((b) => b.className.includes("pointer-events-none"))).toBe(true);
    expect(edgeOf(buttons()[0])).toEqual(["dp-dial-edge"]);
    expect(hub().className).toContain("dp-dial-hub");
    // The hub is the same pane as the petals: no fill of its own.
    expect(hub().className).not.toMatch(/(^|\s)bg-/);
  });

  it("draws each outline once: the edge whole, inside the wedge's outline, cut by no clip, the glass and its tint ending under its middle", async () => {
    // Three contours on one outline (the mask, a clip-path, a rim half outside both) read as a jagged, doubled edge at 125 to 175 %.
    await open();
    const edges = buttons().map((b) => b.querySelector("[data-radial-edge]")!.getAttribute("d")!);
    expect(edges).toEqual(edges.map((_, place) => wedgePath(place, 8, 0.5)));
    for (const b of buttons()) expect(b.style.clipPath).toBe("");
    expect(document.querySelector("[data-radial-tint]")!.getAttribute("d")).toBe(dialPath([0, 1, 2, 3, 4, 5, 6, 7], 8));
    expect(dialPath([2], 8).startsWith(wedgePath(2, 8, 0.5))).toBe(true);
    expect(document.querySelector<HTMLElement>("[data-radial-disc]")!.style.maskImage).toContain(encodeURIComponent(wedgePath(2, 8, 0.5)));
    expect(document.querySelector("[data-radial-light], [data-radial] filter, [data-radial] linearGradient")).toBeNull();
  });

  it("lays one disc of glass under the wedges and the hub, and no wedge, lit or in a level, nor the hub blurs by itself", async () => {
    // A wedge that blurred inside its own clip-path was painted as a rectangle in a rounded pane that clips (round 6).
    const glass = () => [...document.querySelectorAll<HTMLElement>("[data-radial] .dp-dial-glass")];
    await open();
    const disc = document.querySelector<HTMLElement>("[data-radial-dial] > [data-radial-disc]")!;
    expect(disc.className).toContain("rounded-full");
    expect([disc.style.width, disc.style.height, disc.style.clipPath]).toEqual([`${2 * DISC_RADIUS}px`, `${2 * DISC_RADIUS}px`, ""]);
    expect(glass()).toEqual([disc]);
    // Under every wedge: the first thing the dial draws, and never one of their ancestors.
    expect(disc.parentElement!.firstElementChild).toBe(disc);
    expect(disc.childElementCount).toBe(0);
    await act(async () => updateRadial({ hovered: 1 }));
    expect(glass()).toEqual([disc]);
    await act(async () => openArc({ from: { slot: 7 } }));
    expect(glass()).toEqual([document.querySelector("[data-radial-disc]")]);
    expect(level()!.contains(glass()[0])).toBe(false);
    for (const b of items()) expect(b.getAttribute("style")).not.toMatch(/backdrop/);
  });

  it("cuts the glass and its tint to the petals and the hub, no circle behind them, and keeps them under the lit one, which stays in place", async () => {
    await open();
    const outlines = (d: string) => d.match(/M/g)!.length;
    const tint = () => document.querySelector("[data-radial-tint]")!.getAttribute("d")!;
    const mask = () => document.querySelector<HTMLElement>("[data-radial-disc]")!.style.maskImage.match(/url\("data:image\/svg\+xml,[^"]*"\)/g)!;
    // Eight wedges and the hub, a mask image each: none is a circle over the gaps.
    expect(outlines(tint())).toBe(9);
    const rest = mask();
    expect(rest).toHaveLength(9);
    for (const layer of rest) expect(layer).not.toContain("circle");
    await act(async () => updateRadial({ hovered: 0 }));
    // The very images: nothing to load, so no flicker as the pointer goes round.
    expect(outlines(tint())).toBe(9);
    expect(mask()).toEqual(rest);
    expect(buttons()[0].style.translate).toBe("");
  });

  it("puts nothing above the glass that would stop its blur: no filter on the wheel, none in its rule", async () => {
    const css = readSource("index.css");
    const rule = /\.dp-radial\s*\{([^}]*)\}/.exec(css);
    expect(rule?.[1] ?? "").not.toMatch(/filter|opacity|mask|clip-path/);
    expect(css).toMatch(/\.dp-dial-glass\s*\{[^}]*backdrop-filter:\s*var\(--dp-glass-blur\)/);
  });

  it("lights the wedge pointed at with a veil over the same glass, its words in the full ink; the one that ends something in the danger's", async () => {
    await open();
    const state = (at: number) => buttons()[at].getAttribute("data-state");
    await act(async () => updateRadial({ hovered: 1 }));
    expect([state(0), state(1)]).toEqual(["rest", "lit"]);
    for (const at of [0, 1]) expect(states(buttons()[at])).toContain("text-dp-text");
    // The edge is every petal's, and nothing opaque or grown is left.
    expect(edgeOf(buttons()[1])).toEqual(["dp-dial-edge"]);
    expect(buttons()[1].className).not.toMatch(/bg-|scale-|text-dp-on-accent/);
    // "Close": danger.
    await act(async () => updateRadial({ hovered: 4 }));
    expect([state(1), state(4)]).toEqual(["rest", "danger"]);
    expect(states(buttons()[4])).toContain("text-dp-text");
    expect(buttons()[4].querySelector("[data-radial-label] svg")!.getAttribute("class")).toContain("text-dp-danger");
  });

  it("deepens the veil while the mouse holds the petal down", async () => {
    await open();
    await act(async () => updateRadial({ hovered: 1 }));
    expect(buttons()[1].hasAttribute("data-pressed")).toBe(false);
    const at = placeOf(1, 8);
    await pointer(hit(), "pointerdown", at.x, at.y);
    expect(buttons()[1].hasAttribute("data-pressed")).toBe(true);
  });

  it("greys a wedge that cannot run in the third text step, never opacity, and pointed it says so: held, not lit", async () => {
    await open();
    await act(async () => openArc({ from: { slot: 7 } }));
    const copy = items()[0];
    expect(copy.getAttribute("data-state")).toBe("off");
    expect(states(copy)).toContain("text-dp-text-3");
    expect(copy.className).not.toMatch(/opacity/);
    await act(async () => updateRadial({ item: 0 }));
    expect(copy.getAttribute("data-state")).toBe("held");
    expect(states(copy)).toContain("text-dp-text-2");
  });

  it("puts a chevron under the name of a wedge that opens a level, and none on More (its ⋯ is its mark) or a wedge that runs", async () => {
    agentsStore.setState({ agents: [{ id: "claude", available: true }, { id: "codex", available: true }], loaded: true } as never);
    await act(async () =>
      openRadial({ kind: "canvas", client: { x: 300, y: 300 }, center: { x: 300, y: 300 }, context: { project: true, workspaceId: "w1", terminalCount: 1, terminalId: null, at: { x: 40, y: 60 } }, pressed: false, sliding: false, hovered: null }),
    );
    const marked = buttons().map((b) => b.querySelector("[data-radial-opens]") !== null);
    // Arrange (5) and Other agent (6) open a level; the launches, Paste, Fleet and Kanban run.
    expect(marked).toEqual([false, false, false, false, false, true, true, false]);
    expect(buttons().map((b) => b.getAttribute("aria-expanded"))).toEqual([null, null, null, null, null, "false", "false", null]);
    await act(async () => radialStore.setState({ ring: null }));
    await open();
    // The terminal's More is a chip of its own, marked by its own glyph.
    expect(more().querySelector("[data-radial-opens]")).toBeNull();
    expect(more().getAttribute("aria-expanded")).toBe("false");
  });

  it("puts no chevron on a greyed wedge that would open a level: the selection's Arrange for drawings alone", async () => {
    vi.spyOn(RINGS.selection[6]! as unknown as { reason: (ctx: unknown) => string | null }, "reason").mockReturnValue("drawings stay where they are");
    await act(async () =>
      openRadial({ kind: "selection", client: { x: 300, y: 300 }, center: { x: 300, y: 300 }, context: { project: true, workspaceId: "w1", terminalCount: 0, terminalId: null, selectionIds: [], at: { x: 40, y: 60 } }, pressed: false, sliding: false, hovered: null }),
    );
    const arrange = buttons()[6];
    expect(arrange.getAttribute("aria-disabled")).toBe("true");
    expect(arrange.querySelector("[data-radial-opens]")).toBeNull();
    expect(arrange.getAttribute("aria-expanded")).toBeNull();
    vi.restoreAllMocks();
  });

  it("marks the saved layout with an accent edge and a tick under its name", async () => {
    arrangeLayoutStore.setState({ layout: "tree" });
    await act(async () =>
      openRadial({ kind: "canvas", client: { x: 300, y: 300 }, center: { x: 300, y: 300 }, context: { project: true, workspaceId: "w1", terminalCount: 1, terminalId: null, at: { x: 40, y: 60 } }, pressed: false, sliding: false, hovered: null }),
    );
    const arrange = placeOf(5, 8);
    await pointer(hit(), "click", arrange.x, arrange.y);
    const ring = (b: HTMLButtonElement) => b.querySelector("[data-radial-ring]")!.getAttribute("class")!.split(/\s+/);
    expect(ring(items()[6])).toContain("stroke-dp-accent");
    expect(ring(items()[0])).not.toContain("stroke-dp-accent");
    // Under the name, out of the flow: the glyph and the name stay on the wedge's middle.
    const marks = items()[6].querySelector("[data-radial-label]")!.lastElementChild!;
    expect(marks.querySelector("[data-radial-marked]")).not.toBeNull();
    expect(marks.className).toContain("absolute top-full");
    expect(items()[0].querySelector("[data-radial-marked]")).toBeNull();
    arrangeLayoutStore.setState({ layout: "grid" });
  });

  it("keeps a name on one line, ending in an ellipsis rather than wrapping", async () => {
    await open();
    const name = buttons()[0].querySelector<HTMLElement>("[data-radial-label] > span:last-child")!;
    expect(name.className).toContain("truncate");
    expect(name.className).toContain("font-medium");
    expect(name.className).toContain("max-w-full");
  });
});
