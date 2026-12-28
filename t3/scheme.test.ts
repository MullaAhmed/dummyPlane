// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { holdScheme } from "./scheme";

const DARK = "(prefers-color-scheme: dark)";

/** A window on a system that is dark or light, and can change. */
function windowOn(dark: boolean) {
  const system = { dark };
  const heard = new Set<() => void>();
  const win = {
    Event,
    EventTarget,
    localStorage,
    matchMedia: (media: string) => ({ media, get matches() { return media.includes("dark") ? system.dark : media.includes("light") ? !system.dark : false; }, addEventListener: (_: string, tell: () => void) => heard.add(tell) }),
  } as unknown as Window & typeof globalThis;
  return { win, turn: (next: boolean) => { system.dark = next; for (const tell of heard) tell(); } };
}

describe("light or dark, as the page's own code asks it", () => {
  beforeEach(() => localStorage.clear());

  it("is the app's answer, whichever the system is on, and the system's until the app said", () => {
    for (const dark of [true, false]) {
      const { win } = windowOn(dark);
      const say = holdScheme(win);
      expect(win.matchMedia(DARK).matches).toBe(dark);
      for (const scheme of ["light", "dark"] as const) {
        say(scheme);
        expect(win.matchMedia(DARK).matches, `system dark ${dark}, app ${scheme}`).toBe(scheme === "dark");
        expect(win.matchMedia("(prefers-color-scheme: light)").matches).toBe(scheme === "light");
        expect(win.matchMedia("screen and (prefers-color-scheme:dark)").matches).toBe(scheme === "dark");
      }
    }
  });

  it("tells who listens at once when the app's theme changes, once each, and nothing when it did not", () => {
    const { win, turn } = windowOn(true);
    const say = holdScheme(win);
    const heard: boolean[] = [];
    const listen = (event: MediaQueryListEvent) => heard.push(event.matches);
    // As useTheme.ts does: one list listened to, another asked anew for the answer.
    win.matchMedia(DARK).addEventListener("change", listen);
    const old = vi.fn();
    win.matchMedia(DARK).addListener(old);
    const on = vi.fn();
    win.matchMedia(DARK).onchange = on;
    say("light");
    say("light");
    expect(heard).toEqual([false]);
    say("dark");
    expect(heard).toEqual([false, true]);
    expect(old).toHaveBeenCalledTimes(2);
    expect(on).toHaveBeenCalledTimes(2);
    // Windows changes under the app: the app's answer stands.
    turn(false);
    expect(win.matchMedia(DARK).matches).toBe(true);
    expect(heard).toHaveLength(2);
    win.matchMedia(DARK).removeEventListener("change", listen);
    say("light");
    expect(heard).toHaveLength(2);
  });

  it("leaves every other question to the browser", () => {
    const { win } = windowOn(true);
    holdScheme(win)("light");
    for (const query of ["(width < 48rem)", "(prefers-reduced-motion: reduce)", `${DARK} and (width > 10px)`]) expect(win.matchMedia(query).media).toBe(query);
    expect(win.matchMedia(`${DARK} and (width > 10px)`).matches).toBe(true);
  });

  it("forgets a look this browser kept, which the page would follow in place of the answer, and nothing else", () => {
    localStorage.setItem("t3code:theme-appearance-mode", "dark");
    localStorage.setItem("t3code:theme", "ocean");
    localStorage.setItem("other", "kept");
    holdScheme(windowOn(true).win);
    expect({ ...localStorage }).toEqual({ other: "kept" });
  });
});

it("the bridge says the app's scheme to the page's own code with each theme it takes", () => {
  const bridge = readFileSync("t3/bridge.ts", "utf8");
  // Held as the bridge starts, so before the page's own modules ask.
  expect(bridge).toMatch(/^const sayScheme = holdScheme\(window\);$/m);
  const taken = /if \(message\.dp === "theme"\) \{([\s\S]*?)\n {2}\}/.exec(bridge)![1];
  // The page writes its own colours when it is told: the app's are laid again after.
  expect(taken).toMatch(/sayScheme\(theme\.scheme\);\s*holdTheme\(\);/);
});
