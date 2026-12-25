// @vitest-environment happy-dom
/** Full auto before Rust has said whether it is on: the window says it does not know, and never shows off. */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";

const fake = vi.hoisted(() => ({ state: vi.fn(), off: vi.fn() }));
vi.mock("@excalidraw/excalidraw", () => ({}));
vi.mock("@/ipc/fullAuto", async (original) => ({ ...(await original<object>()), fullAutoState: fake.state, fullAutoTurnOff: fake.off }));
vi.mock("@tauri-apps/api/event", () => ({ listen: () => Promise.resolve(() => undefined) }));

import { FullAutoGroup } from "@/settings/sections/FullAutoGroup";
import { FullAutoMark } from "@/shell/FullAutoMark";
import { AGAIN_MS, ANSWER_MS, fullAutoStore, installFullAuto } from "./fullAutoStore";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const OFF = { on: false, since: null, passed: [] };
const ON = { on: true, since: Date.UTC(2026, 11, 23, 14, 2), passed: [] };

let root: Root;
let host: HTMLDivElement;
const mark = () => host.querySelector("[data-full-auto-mark]");
const row = () => host.querySelector('[data-setting="full-auto"]')!;
const box = () => row().querySelector('[role="switch"]');

beforeEach(async () => {
  vi.useFakeTimers();
  fake.state.mockReset();
  fake.off.mockReset().mockResolvedValue(OFF);
  fullAutoStore.setState(fullAutoStore.getInitialState(), true);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  await act(async () =>
    root.render(
      <TooltipProvider>
        <FullAutoMark />
        <FullAutoGroup />
      </TooltipProvider>,
    ),
  );
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
});

describe("Full auto before Rust has answered", () => {
  it("has no switch, which would read as off", () => {
    expect(box()).toBeNull();
    expect(row().textContent).toContain("Reading…");
    expect(mark()).toBeNull();
  });

  it("says it could not be read when the first read fails, and asks again until it is answered", async () => {
    fake.state.mockRejectedValue(new Error("gone"));
    await act(async () => installFullAuto());
    expect(mark()?.textContent).toBe("Full auto: could not be read");
    expect(row().textContent).toContain("Could not be read");
    expect(box()).toBeNull();
    fake.state.mockResolvedValue(ON);
    await act(async () => void (await vi.advanceTimersByTimeAsync(AGAIN_MS)));
    expect(mark()?.textContent).toBe("Full auto");
    expect(box()?.getAttribute("aria-checked")).toBe("true");
  });

  it("says so when the answer is late, and takes it when it comes", async () => {
    let answer!: (state: typeof OFF) => void;
    fake.state.mockReturnValue(new Promise((done) => (answer = done)));
    const installed = installFullAuto();
    await act(async () => void (await vi.advanceTimersByTimeAsync(ANSWER_MS)));
    expect(mark()?.textContent).toBe("Full auto: could not be read");
    await act(async () => {
      answer(OFF);
      await installed;
    });
    expect(mark()).toBeNull();
    expect(box()?.getAttribute("aria-checked")).toBe("false");
  });

  it("can be turned off from the row, and reads off only once Rust says so", async () => {
    fullAutoStore.setState({ unread: true });
    await act(async () => undefined);
    await act(async () => row().querySelector<HTMLButtonElement>('[aria-label="Turn off Full auto"]')!.click());
    expect(fake.off).toHaveBeenCalledTimes(1);
    expect(mark()).toBeNull();
    expect(box()?.getAttribute("aria-checked")).toBe("false");
  });
});
