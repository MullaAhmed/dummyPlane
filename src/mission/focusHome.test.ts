// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { focusHome, keepFocusIn } from "./focusHome";

/**
 * Where the keyboard goes once an answer took its control away (a prompt answered, Launch disabled): a Fleet's panel is
 * a section with its status line and its foot; the canvas around it takes a key typed where nothing holds the focus.
 */

let page: HTMLElement | null = null;

/** A panel as the mission's: a status line that takes the focus by script, a foot with controls. */
function panelOf(foot: string): HTMLElement {
  const panel = document.createElement("section");
  panel.innerHTML = `<header data-mission-status tabindex="-1">Status</header><div data-mission-body><input data-body-field /></div><div data-mission-foot>${foot}</div>`;
  document.body.append(panel);
  page = panel;
  return panel;
}

afterEach(() => {
  page?.remove();
  page = null;
  (document.activeElement as HTMLElement | null)?.blur();
  document.body.replaceChildren();
});

const active = () => document.activeElement;

describe("focusHome", () => {
  it("moves the keyboard, once lost, to the first enabled button of the foot", () => {
    const panel = panelOf(`<button id="not-now">Not now</button><button id="land">Land</button>`);
    expect(active()).toBe(document.body);
    focusHome(panel);
    expect(active()).toBe(panel.querySelector("#not-now"));
  });

  it("goes to the foot's first enabled input when it comes before any button", () => {
    const panel = panelOf(`<input id="answer" /><button id="open">Open</button>`);
    focusHome(panel);
    expect(active()).toBe(panel.querySelector("#answer"));
  });

  it("skips what is disabled, and goes to the status line when the foot has nothing enabled", () => {
    const panel = panelOf(`<button id="off" disabled>Launching…</button><input id="locked" disabled />`);
    focusHome(panel);
    expect(active()).toBe(panel.querySelector("header[data-mission-status]"));
    panel.querySelector("[data-mission-foot]")!.insertAdjacentHTML("beforeend", `<button id="on">Stop</button>`);
    (document.activeElement as HTMLElement).blur();
    focusHome(panel);
    expect(active()).toBe(panel.querySelector("#on"));
  });

  it("goes to the status line when the foot is empty, between missions", () => {
    const panel = panelOf("");
    focusHome(panel);
    expect(active()).toBe(panel.querySelector("header[data-mission-status]"));
  });

  it("takes only a control of the foot: a button of the body is not its home", () => {
    const panel = panelOf("");
    panel.querySelector("[data-mission-body]")!.insertAdjacentHTML("beforeend", `<button id="body-button">Link</button>`);
    focusHome(panel);
    expect(active()).not.toBe(panel.querySelector("#body-button"));
    expect(active()).toBe(panel.querySelector("header[data-mission-status]"));
  });

  it("moves nothing while a control still holds the keyboard: a field the user types in, a button still there", () => {
    const panel = panelOf(`<button id="land">Land</button>`);
    const field = panel.querySelector<HTMLInputElement>("[data-body-field]")!;
    field.focus();
    focusHome(panel);
    expect(active()).toBe(field);
    // A control of the foot that kept the focus keeps it, whatever comes first.
    panel.querySelector("[data-mission-foot]")!.insertAdjacentHTML("afterbegin", `<button id="first">First</button>`);
    const land = panel.querySelector<HTMLButtonElement>("#land")!;
    land.focus();
    focusHome(panel);
    expect(active()).toBe(land);
  });

  it("moves nothing for a focus held outside the panel: another terminal's, the page's field", () => {
    const panel = panelOf(`<button id="land">Land</button>`);
    const outside = document.createElement("textarea");
    document.body.append(outside);
    outside.focus();
    focusHome(panel);
    expect(active()).toBe(outside);
  });

  it("takes the keyboard back from a control that was disabled under it", () => {
    const panel = panelOf(`<button id="launch">Launch the mission</button>`);
    const launch = panel.querySelector<HTMLButtonElement>("#launch")!;
    launch.focus();
    expect(active()).toBe(launch);
    launch.disabled = true;
    // happy-dom keeps a disabled control as the active element (a browser drops it to the page): both are lost.
    focusHome(panel);
    expect(active()).toBe(panel.querySelector("header[data-mission-status]"));
  });

  it("takes the keyboard back from a control that left the page", () => {
    const panel = panelOf(`<button id="land">Land</button><button id="stop">Stop</button>`);
    const land = panel.querySelector<HTMLButtonElement>("#land")!;
    land.focus();
    land.remove();
    focusHome(panel);
    expect(active()).toBe(panel.querySelector("#stop"));
  });

  it("does nothing for a panel that is gone, or never was", () => {
    const panel = panelOf(`<button id="land">Land</button>`);
    panel.remove();
    expect(() => focusHome(panel)).not.toThrow();
    expect(() => focusHome(null)).not.toThrow();
    expect(active()).toBe(document.body);
  });
});

describe("keepFocusIn", () => {
  /** A frame the test steps by hand: the check waits for it, as it waits for the screen to change. */
  function frames() {
    const queued: (() => void)[] = [];
    return {
      frame: (run: () => void) => void queued.push(run),
      queued: () => queued.length,
      step: () => queued.splice(0).forEach((run) => run()),
    };
  }

  it("runs the answer first, then checks on the next frame, not before", () => {
    const panel = panelOf(`<button id="stop">Stop</button>`);
    const { frame, queued, step } = frames();
    const keep = keepFocusIn(() => panel, frame);
    const answer = vi.fn();
    keep(answer);
    expect(answer).toHaveBeenCalledTimes(1);
    // The screen has not changed yet: nothing moved.
    expect(queued()).toBe(1);
    expect(active()).toBe(document.body);
    step();
    expect(active()).toBe(panel.querySelector("#stop"));
  });

  it("reads the panel when the frame comes, not when the answer was given", () => {
    const first = panelOf(`<button id="a">A</button>`);
    const { frame, step } = frames();
    let panel: HTMLElement | null = first;
    const keep = keepFocusIn(() => panel, frame);
    keep(() => undefined);
    // The prompt's answer re-rendered the panel: the new one is where the keyboard goes.
    first.remove();
    panel = panelOf(`<button id="b">B</button>`);
    step();
    expect(active()).toBe(panel.querySelector("#b"));
    // No panel mounted by then: nothing to do, nothing thrown.
    keep(() => undefined);
    panel = null;
    expect(() => step()).not.toThrow();
  });

  it("checks once more when an answer that waits settles: the prompt goes with its result", async () => {
    const panel = panelOf(`<button id="land">Land</button><button id="stop">Stop</button>`);
    const { frame, queued, step } = frames();
    const keep = keepFocusIn(() => panel, frame);
    const land = panel.querySelector<HTMLButtonElement>("#land")!;
    land.focus();
    let settle: () => void = () => undefined;
    keep(() => new Promise<void>((resolve) => (settle = resolve)));
    step();
    // The control still stands while the answer is under way: the keyboard stays on it.
    expect(active()).toBe(land);
    expect(queued()).toBe(0);
    land.remove();
    settle();
    await Promise.resolve();
    await Promise.resolve();
    expect(queued()).toBe(1);
    step();
    expect(active()).toBe(panel.querySelector("#stop"));
  });

  it("leaves the keyboard where the user put it meanwhile: a click on the canvas while a slow answer runs is not undone when it settles", async () => {
    const panel = panelOf(`<button id="stop">Stop</button>`);
    const { frame, queued, step } = frames();
    const keep = keepFocusIn(() => panel, frame);
    let settle: () => void = () => undefined;
    keep(() => new Promise<void>((resolve) => (settle = resolve)));
    step();
    const stop = panel.querySelector<HTMLButtonElement>("#stop")!;
    expect(active()).toBe(stop);
    // A click on the bare canvas: nothing holds the keyboard, and Stop, where the first look put it, is still there.
    stop.blur();
    expect(active()).toBe(document.body);
    settle();
    await Promise.resolve();
    await Promise.resolve();
    expect(queued()).toBe(1);
    step();
    expect(active()).toBe(document.body);
  });

  it("checks again when the answer fails, and the failure stays the answer's own: no unhandled rejection", async () => {
    const panel = panelOf(`<button id="stop">Stop</button>`);
    const { frame, queued, step } = frames();
    const keep = keepFocusIn(() => panel, frame);
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    try {
      const failing = Promise.reject(new Error("the merge failed"));
      // The caller's own handling of its failure: this only waits for it.
      failing.catch(() => undefined);
      keep(() => failing);
      step();
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(queued()).toBe(1);
      step();
      expect(active()).toBe(panel.querySelector("#stop"));
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(unhandled).not.toHaveBeenCalled();
    } finally {
      process.off("unhandledRejection", unhandled);
    }
  });

  it("with a frame that runs at once, sends the keyboard home as the answer returns", () => {
    const panel = panelOf(`<button id="not-now">Not now</button><button id="land">Land</button>`);
    const keep = keepFocusIn(() => panel, (run) => run());
    keep(() => undefined);
    expect(active()).toBe(panel.querySelector("#not-now"));
    // An answer that holds a control's focus is not displaced by the check that follows it.
    const land = panel.querySelector<HTMLButtonElement>("#land")!;
    land.focus();
    keep(() => undefined);
    expect(active()).toBe(land);
  });

  it("runs the answer once, whatever it returns", () => {
    const panel = panelOf(`<button id="stop">Stop</button>`);
    const keep = keepFocusIn(() => panel, (run) => run());
    for (const result of [undefined, Promise.resolve()]) {
      const answer = vi.fn(() => result);
      keep(answer);
      expect(answer).toHaveBeenCalledTimes(1);
    }
  });

  it("runs on the real next frame when none is given", async () => {
    const panel = panelOf(`<button id="stop">Stop</button>`);
    const keep = keepFocusIn(() => panel);
    keep(() => undefined);
    await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
    expect(active()).toBe(panel.querySelector("#stop"));
  });

  it("does not throw when the answer returns something that is no promise", () => {
    const panel = panelOf(`<button id="stop">Stop</button>`);
    const { frame, step } = frames();
    const keep = keepFocusIn(() => panel, frame);
    for (const result of [undefined, 3, "x", { then: undefined }, null]) {
      expect(() => keep(() => result)).not.toThrow();
    }
    step();
    expect(active()).toBe(panel.querySelector("#stop"));
  });
});
