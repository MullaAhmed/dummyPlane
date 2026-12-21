// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { clearMocks, mockIPC, mockWindows } from "@tauri-apps/api/mocks";
import { accountsStore } from "@/accounts/store";
import { askBeforeStart } from "@/agents/startQuestion";
import { TooltipProvider } from "@/components/ui/tooltip";
import { projectsStore } from "@/store/projects";
import LibrarySection from "../LibrarySection";
import { useLibrary } from "../store";
import { libraryItem } from "../testItem";
import type { LibraryItem } from "../types";
import { SetupActs } from "./acts";
import { STARTS_HOLD_BACK } from "./holds";
import { SetupQuestionHost } from "./SetupQuestionHost";

vi.mock("@excalidraw/excalidraw", () => ({}));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/*
 * The screens of approval and the hold at a start come together: an agent goes without something only where a screen says
 * so. What the screens show in full is LibrarySection.test.tsx's and SetupQuestion.test.tsx's.
 */
let root: Root;
let asked: string[];
const setupActs = { approve: vi.fn(), startWithout: vi.fn(), takeBack: vi.fn() };
const items: LibraryItem[] = [libraryItem("preset", "mine", { name: "Mine", description: "Reviews a change", approval: "waiting" }), libraryItem("skill", "lint", { name: "Lint", content: "## Steps", approval: "changed" })];

beforeEach(async () => {
  asked = [];
  mockWindows("main");
  mockIPC((command) => {
    asked.push(command);
    if (command === "library_list") return items;
    return null;
  });
  accountsStore.setState({ loaded: true, profiles: [], active: null });
  projectsStore.setState({ view: "project", activeId: "p1" });
  useLibrary.setState({ byProject: {} });
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () =>
    root.render(
      <TooltipProvider>
        <SetupActs value={setupActs}>
          <LibrarySection />
          <SetupQuestionHost />
        </SetupActs>
      </TooltipProvider>,
    ),
  );
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  clearMocks();
});

it("the screens of approval are on in a build whose starts hold back", () => {
  expect(STARTS_HOLD_BACK).toBe(true);
  const starts = readFileSync(resolve(__dirname, "../../../src-tauri/src/commands/agents.rs"), "utf8");
  // Both the terminals' starts and the chats' kits ask it (`library::hold::for_start`).
  expect(starts).toMatch(/hold::for_start\(/);
});

it("looks for what waits where the Library is open, and at a start the person makes", async () => {
  expect(asked).toContain("library_waiting");
  asked = [];
  await act(async () => {
    void askBeforeStart({ projectId: "p1", program: "claude" });
    await Promise.resolve();
  });
  expect(asked).toContain("library_waiting");
});
