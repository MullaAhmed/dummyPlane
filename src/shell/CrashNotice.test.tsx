// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { clearMocks, mockIPC, mockWindows } from "@tauri-apps/api/mocks";
import { AppCrash, CrashNotice } from "./CrashNotice";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

beforeEach(() => {
  mockWindows("main");
  mockIPC((cmd) => (cmd === "plugin:window|is_maximized" ? false : undefined), { shouldMockEvents: true });
});
afterEach(() => clearMocks());

async function show(node: React.ReactNode) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(node));
  return { host, done: () => act(async () => root.unmount()).then(() => host.remove()) };
}

it("leads a broken part with what to do, and keeps the error's own words for last", async () => {
  const view = await show(<CrashNotice error={new Error("t.map is not a function")} retry={vi.fn()} />);
  const parts = [...view.host.querySelectorAll("p, button")].map((e) => e.textContent);
  expect(parts).toEqual(["This part of the interface hit an error", "The rest still works: try this part again", "Try again", "Open the logs folder", "t.map is not a function"]);
  await view.done();
});

it("leads a broken interface with what survives and how to go on, then the error", async () => {
  const view = await show(<AppCrash error={new Error("boom")} />);
  const parts = [...view.host.querySelectorAll('[role="alert"] p, [role="alert"] button')].map((e) => e.textContent);
  expect(parts).toEqual(["The interface hit an error", "Your agents keep running: reloading the interface finds them again", "Reload the interface", "Open the logs folder", "boom"]);
  await view.done();
});
