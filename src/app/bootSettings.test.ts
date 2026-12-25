// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from "vitest";
import { clearMocks, mockIPC, mockWindows } from "@tauri-apps/api/mocks";
import { agentsPanelStore } from "@/agents/agentsPanelState";
import { modelRouterStore } from "./modelRouterSetting";
import { selectCopyStore } from "./selectCopySetting";
import { loadBootSettings } from "./bootSettings";

// Excalidraw does not load under Vitest.
vi.mock("@excalidraw/excalidraw", () => ({}));

afterEach(clearMocks);

/** Rust answers every call it holds at once, each `turn` later: the turns are the trips made one after another. */
function heldBackend(answer: (cmd: string, args: Record<string, unknown>) => unknown) {
  const asked: string[] = [];
  let held: (() => void)[] = [];
  mockWindows("main");
  mockIPC((cmd, args) => {
    asked.push(cmd);
    return new Promise((resolve, reject) => {
      held.push(() => {
        try {
          resolve(answer(cmd, (args ?? {}) as Record<string, unknown>));
        } catch (error) {
          reject(error);
        }
      });
    });
  });
  const run = async (work: Promise<unknown>) => {
    let done = false;
    void work.finally(() => (done = true));
    let turns = 0;
    for (;;) {
      // Everything already answered runs to its next call (a lazy import among them) before the next turn.
      for (let i = 0; i < 20 && !done && held.length === 0; i++) await new Promise((resolve) => setTimeout(resolve, 5));
      if (done) return turns;
      const now = held;
      held = [];
      turns++;
      now.forEach((reply) => reply());
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
  };
  return { asked, run };
}

it("reads the settings of the start side by side: a handful of trips one after another, whatever their number", async () => {
  const backend = heldBackend(() => null);
  const turns = await backend.run(loadBootSettings());
  expect(backend.asked.filter((cmd) => cmd === "get_setting").length).toBeGreaterThan(20);
  // 30 when they were read one by one.
  expect(turns).toBeLessThanOrEqual(4);
});

it("one that cannot be read keeps its default and holds back none of the others", async () => {
  const backend = heldBackend((_, { key }) => {
    if (key === "agents.modelRouter") throw new Error("locked");
    return key === "ui.copyOnSelect" ? false : key === "ui.agentsPanel" ? "closed" : null;
  });
  await backend.run(loadBootSettings());
  expect(modelRouterStore.getState().on).toBe(true);
  expect(selectCopyStore.getState().enabled).toBe(false);
  expect(agentsPanelStore.getState().open).toBe(false);
});
