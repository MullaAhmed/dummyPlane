// @vitest-environment happy-dom
/**
 * Full auto in the window: the switch shows what Rust answers, the title bar's mark turns it off, the modes of chats
 * reach Rust once per change, and no way in leads from an agent's tools or the chat page to turning it on.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";

const fake = vi.hoisted(() => ({
  state: vi.fn(),
  on: vi.fn(),
  off: vi.fn(),
  mode: vi.fn(),
  listeners: new Map<string, (event: { payload: unknown }) => void>(),
}));
vi.mock("@excalidraw/excalidraw", () => ({}));
vi.mock("@/ipc/fullAuto", async (original) => ({
  ...(await original<object>()),
  fullAutoState: fake.state,
  fullAutoTurnOn: fake.on,
  fullAutoTurnOff: fake.off,
  fullAutoScopes: fake.mode,
}));
vi.mock("@tauri-apps/api/event", () => ({
  listen: (name: string, handler: (event: { payload: unknown }) => void) => {
    fake.listeners.set(name, handler);
    return Promise.resolve(() => undefined);
  },
}));
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn() }) }));

import { FullAutoGroup } from "@/settings/sections/FullAutoGroup";
import { FullAutoMark } from "@/shell/FullAutoMark";
import { messages } from "@/i18n";
import { fullAutoMessages } from "./fullAutoMessages";
import { toast } from "sonner";
import { fullAutoStore, installFullAuto, turnOff } from "./fullAutoStore";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const OFF = { on: false, since: null, passed: [] };
const ON = { on: true, since: Date.UTC(2026, 11, 23, 14, 2), passed: [{ at: Date.UTC(2026, 11, 23, 14, 5), node: "n-builder", tool: "Bash", what: "a recursive delete outside its folder: D:/work/example-project-old" }] };

let root: Root;
let host: HTMLDivElement;

async function render(node: React.ReactNode) {
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  await act(async () => root.render(<TooltipProvider>{node}</TooltipProvider>));
}

beforeEach(() => {
  fake.state.mockReset().mockResolvedValue(OFF);
  fake.on.mockReset();
  fake.off.mockReset().mockResolvedValue(OFF);
  fake.mode.mockReset().mockResolvedValue(undefined);
  fake.listeners.clear();
  vi.mocked(toast.error).mockClear();
  fullAutoStore.setState({ ...OFF, busy: false, known: true, unread: false });
});

afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
});

describe("the store", () => {
  it("loads what Rust holds, and on each event reads it again, whatever the event carries", async () => {
    fake.state.mockResolvedValue(ON);
    await installFullAuto();
    expect(fullAutoStore.getState().on).toBe(true);
    // A window that emits "off" while Rust holds on: Rust is read again, and on is shown.
    fake.listeners.get("full-auto")?.({ payload: OFF });
    await vi.waitFor(() => expect(fake.state).toHaveBeenCalledTimes(2));
    expect(fullAutoStore.getState().on).toBe(true);
    fake.state.mockResolvedValue(OFF);
    fake.listeners.get("full-auto-passed")?.({ payload: { at: 1, node: "fake", tool: "Bash", what: "deleted D:/x" } });
    await vi.waitFor(() => expect(fullAutoStore.getState().on).toBe(false));
    expect(fullAutoStore.getState().passed.some((one) => one.node === "fake")).toBe(false);
  });

  it("keeps what Rust said last when its state cannot be read: never off on its own word", async () => {
    fullAutoStore.setState({ ...ON, busy: false, known: true, unread: false });
    fake.state.mockRejectedValue(new Error("gone"));
    await installFullAuto();
    expect(fullAutoStore.getState().on).toBe(true);
    expect(fullAutoStore.getState().passed).toEqual(ON.passed);
  });

  it("stays on, with a toast, when Rust fails to turn it off, and shows what Rust holds then", async () => {
    fullAutoStore.setState({ ...ON, busy: false, known: true, unread: false });
    fake.off.mockRejectedValue(new Error("no answer"));
    fake.state.mockResolvedValue(ON);
    await turnOff();
    expect(toast.error).toHaveBeenCalledTimes(1);
    expect(fullAutoStore.getState().on).toBe(true);
    // Neither call answered: still on.
    fake.state.mockRejectedValue(new Error("no answer"));
    await turnOff();
    expect(fullAutoStore.getState().on).toBe(true);
    // Off after all, its answer lost: off.
    fake.state.mockResolvedValue(OFF);
    await turnOff();
    expect(fullAutoStore.getState().on).toBe(false);
  });

  it("shows on until Rust has answered that it is off", async () => {
    fullAutoStore.setState({ ...ON, busy: false, known: true, unread: false });
    let answer: (state: typeof OFF) => void = () => undefined;
    fake.off.mockReturnValue(new Promise((done) => (answer = done)));
    const off = turnOff();
    expect(fullAutoStore.getState().on).toBe(true);
    answer(OFF);
    await off;
    expect(fullAutoStore.getState().on).toBe(false);
  });
});

describe("the setting", () => {
  const box = () => host.querySelector<HTMLButtonElement>('[data-setting="full-auto"] [role="switch"]')!;

  it("says in front what the person takes on, and behind its button what goes through, what is refused, and that it is off at each start", async () => {
    await render(<FullAutoGroup />);
    expect(box().getAttribute("aria-checked")).toBe("false");
    expect(host.textContent).toContain('Without asking you, agents in Auto or "Edit and run" run commands, delete temporary folders and leftover worktrees, push, merge and post in your name. dummyPlane cannot see what a script or program does once it runs.');
    expect(host.textContent).not.toContain("force pushes");
    const more = host.querySelector<HTMLButtonElement>("[data-more-about]")!;
    expect(more.textContent).toBe("What it allows and refuses");
    // The row is the switch's label: the press is cancelled, so that a browser hands it to no switch. happy-dom hands it
    // on all the same; Chrome does not (seen in the story).
    fake.on.mockResolvedValue(OFF);
    const press = new MouseEvent("click", { bubbles: true, cancelable: true });
    await act(async () => void more.dispatchEvent(press));
    expect(press.defaultPrevented).toBe(true);
    const words = document.querySelector("[data-more-about-text]")?.textContent ?? "";
    for (const part of ["Edit and run", "GitHub and Linear", "each noted here and in the chat", "Chrome add-on is not covered", "cannot see what a script or program does", "a drive's root", "your home folder", "force pushes", "decide yourself", "Questions already waiting still need your answer", "Off again each time dummyPlane starts"]) {
      expect(words).toContain(part);
    }
  });

  it("checked, asks Rust and shows its answer: on only when the person said yes", async () => {
    await render(<FullAutoGroup />);
    fake.on.mockResolvedValueOnce(OFF);
    await act(async () => box().click());
    expect(fake.on).toHaveBeenCalledTimes(1);
    expect(box().getAttribute("aria-checked")).toBe("false");
    fake.on.mockResolvedValueOnce(ON);
    await act(async () => box().click());
    expect(box().getAttribute("aria-checked")).toBe("true");
    expect(host.textContent).toContain("Let through since");
    expect(host.textContent).toContain("D:/work/example-project-old");
  });

  it("stays off while the person is asked, and after an error", async () => {
    await render(<FullAutoGroup />);
    let answer!: (state: typeof ON) => void;
    fake.on.mockReturnValueOnce(new Promise((yes) => (answer = yes)));
    await act(async () => box().click());
    expect(fake.on).toHaveBeenCalledTimes(1);
    expect(box().getAttribute("aria-checked")).toBe("false");
    await act(async () => answer(ON));
    expect(box().getAttribute("aria-checked")).toBe("true");
    await act(async () => fullAutoStore.setState({ ...OFF, busy: false, known: true, unread: false }));
    fake.on.mockRejectedValueOnce(new Error("no dialog"));
    await act(async () => box().click());
    expect(box().getAttribute("aria-checked")).toBe("false");
  });

  it("unchecked, turns it off", async () => {
    fullAutoStore.setState({ ...ON, busy: false, known: true, unread: false });
    await render(<FullAutoGroup />);
    await act(async () => box().click());
    expect(fake.off).toHaveBeenCalledTimes(1);
    expect(fake.on).not.toHaveBeenCalled();
    expect(box().getAttribute("aria-checked")).toBe("false");
  });
});

describe("the title bar's mark", () => {
  it("shows only while on, and its × turns it off", async () => {
    await render(<FullAutoMark />);
    expect(host.querySelector("[data-full-auto-mark]")).toBeNull();
    await act(async () => fullAutoStore.setState({ ...ON, busy: false, known: true, unread: false }));
    expect(host.querySelector("[data-full-auto-mark]")?.textContent).toContain("Full auto");
    await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Turn off Full auto"]')!.click());
    expect(fake.off).toHaveBeenCalledTimes(1);
    expect(host.querySelector("[data-full-auto-mark]")).toBeNull();
  });
});

describe("no way in", () => {
  const ROOT = join(__dirname, "..", "..");
  const files = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      const path = join(dir, name);
      if (name === "node_modules" || name === "vendor" || name === "dist") return [];
      if (statSync(path).isDirectory()) return files(path);
      return /\.(ts|tsx)$/.test(name) && !/\.(test|stories)\.tsx?$/.test(name) ? [path] : [];
    });
  const sources = [...files(join(ROOT, "src")), ...files(join(ROOT, "t3")).filter((path) => !path.includes(join("t3", "vendor")))];
  const where = (pattern: RegExp) => sources.filter((path) => pattern.test(readFileSync(path, "utf8"))).map((path) => relative(ROOT, path).replace(/\\/g, "/"));

  it("says the same rule in the setting and in the dialog that turns it on, word for word", () => {
    const dialog = readFileSync(join(ROOT, "src-tauri", "src", "commands", "full_auto.rs"), "utf8").replace(/\\\r?\n\s*/g, "");
    const { front, rules } = messages(fullAutoMessages);
    const shared = rules.slice(1, 4);
    expect(shared[0]).toMatch(/^Under Full auto, a delete outside an agent's own folder goes on only in the system's temp folder/);
    expect(shared[1]).toContain("Claude's own Chrome add-on is not covered.");
    expect(shared[2]).toContain("a single file is not.");
    for (const rule of shared) expect(dialog).toContain(rule);
    for (const text of [rules[0], dialog]) expect(text).toContain("post, merge and run workflows on GitHub and Linear in your name");
    expect(front).not.toBe("");
    // The title asks: no line tells which button to press, as it reads otherwise off Windows.
    expect(dialog).not.toContain("Choose OK");
  });

  it("names Full auto's commands in one file only, but for turning it off, which a paired browser may", () => {
    expect(where(/full_auto_turn_on|full_auto_scopes/)).toEqual(["src/ipc/fullAuto.ts"]);
    expect(where(/full_auto_turn_off/)).toEqual(["src/follower/changes.ts", "src/ipc/fullAuto.ts"]);
    // Nor does the browser's page name the window's own way on.
    expect(where(/fullAutoTurnOn|askToTurnOn/).filter((path) => path.startsWith("src/follower/"))).toEqual([]);
  });

  it("makes its quiet lines from Rust's event alone, never from words", () => {
    expect(where(/addFullAutoLine\(/)).toEqual(["src/agents/fullAutoLines.ts", "src/agents/fullAutoStore.ts"]);
  });

  it("is reached by no agent tool, no page of the chat page and nothing of its bridge", () => {
    const reaching = where(/ipc\/fullAuto|fullAutoStore|askToTurnOn/);
    const reached = reaching.filter((path) => path.startsWith("src/mcp/") || path.startsWith("src/chat/client/") || path.startsWith("t3/") || path.startsWith("src/links/"));
    expect(reached).toEqual([]);
    // Only the setting's row, the mark, the store, its lines (a type) and the boot reach it, and a browser's page: it reads whether it is on (and a type).
    expect(reaching.sort()).toEqual(["src/agents/fullAutoLines.ts", "src/agents/fullAutoStore.ts", "src/app/bootSettings.ts", "src/engine/fullAutoModes.ts", "src/follower/SettingsView.tsx", "src/follower/changes.ts","src/settings/sections/FullAutoGroup.tsx", "src/shell/FullAutoMark.tsx"]);
  });
});
