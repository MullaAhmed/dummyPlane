// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { call } from "@/ipc/invoke";
import { projectsStore } from "@/store/projects";
import App from "../App";
import { getCurrentWindow, listen, openUrl, setHost } from ".";
import { plainHost } from "./plain";

// The canvas and the palette pull Excalidraw, which does not load under Vitest.
vi.mock("@excalidraw/excalidraw", () => ({}));
vi.mock("@/home/HomeScreen", () => ({ HomeScreen: () => <div data-home /> }));
vi.mock("@/shell/ProjectView", () => ({ ProjectView: () => null }));
vi.mock("@/commands/Palette", () => ({ Palette: () => null }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** As a PC with nothing on it would answer: the lists empty, every other read absent. */
const emptyPc = (command: string) => {
  if (command === "agent_activity_snapshot") return Promise.resolve({ activities: [], hooksAvailable: true });
  return Promise.resolve(/list|unheard|subagent_snapshot|links_take/.test(command) ? [] : null);
};

it("takes the plain host where there is no Tauri, and refuses what it cannot do", async () => {
  expect("__TAURI_INTERNALS__" in window).toBe(false);
  await import("./choose");
  await expect(call("list_projects")).rejects.toMatchObject({ name: "AppError", message: '"list_projects" needs dummyPlane\'s own window' });
  await expect(openUrl("file:///C:/secret")).rejects.toMatchObject({ kind: "io" });
  await expect(getCurrentWindow().close()).rejects.toMatchObject({ kind: "io" });
  const stop = await listen("pty-exit", () => undefined);
  stop();
});

it("starts the whole interface with no Tauri, to Home", async () => {
  setHost(plainHost(emptyPc));
  const failed = vi.spyOn(console, "error");
  const page = document.createElement("div");
  document.body.append(page);
  const root = createRoot(page);
  await act(async () => root.render(<App />));
  await act(() => vi.waitFor(() => expect(projectsStore.getState().view).not.toBe("loading")));
  expect(projectsStore.getState().error).toBeUndefined();
  expect(page.querySelector("[data-home]")).not.toBeNull();
  expect(failed).not.toHaveBeenCalled();
  await act(async () => root.unmount());
});
