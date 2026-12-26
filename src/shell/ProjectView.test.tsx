// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { clearMocks, mockIPC, mockWindows } from "@tauri-apps/api/mocks";
import { afterEach, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import { projectsStore } from "@/store/projects";
import { workspacesStore } from "@/store/workspaces";
import { ProjectView } from "./ProjectView";

vi.mock("@excalidraw/excalidraw", () => ({}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => {
  document.body.innerHTML = "";
  clearMocks();
});

it("reads the tabs again when Try again is pressed after they could not be loaded", async () => {
  let reads = 0;
  mockWindows("main");
  mockIPC((cmd) => {
    if (cmd === "list_workspaces") {
      reads += 1;
      return Promise.reject("database is locked");
    }
    if (cmd === "list_agents" || cmd === "list_shells") return [];
    return null;
  });
  projectsStore.setState({ activeId: "p1" });
  workspacesStore.setState({ projectId: "p1", status: "error", error: "database is locked", workspaces: [], activeId: null });
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  await act(async () => root.render(<TooltipProvider><ProjectView /></TooltipProvider>));

  const again = [...host.querySelectorAll("button")].find((button) => button.textContent === "Try again")!;
  await act(async () => again.click());

  expect(reads).toBe(1);
  await vi.waitFor(() => expect(host.querySelector('[role="alert"]')?.textContent).toContain("Could not load the tabs"));
  await act(async () => root.unmount());
});
