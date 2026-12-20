// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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
 * As the app is built now. When starts hold back what is not approved, STARTS_HOLD_BACK turns, the first test says so,
 * and the others go: what approval shows then is LibrarySection.test.tsx's and SetupQuestion.test.tsx's.
 */
let root: Root;
let asked: string[];
const setupActs = { approve: vi.fn(), startWithout: vi.fn() };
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

it("nothing holds a start back yet", () => {
  expect(STARTS_HOLD_BACK).toBe(false);
});

describe("as long as starts hold nothing back", () => {
  it("shows no approval: no row of what waits, no word of it on an item, no button", async () => {
    const rows = [...document.querySelectorAll<HTMLElement>("[data-library] button")].filter((one) => /^(Mine|Lint)/.test(one.textContent!));
    expect(rows).toHaveLength(2);
    for (const row of rows) {
      await act(async () => row.click());
      expect(document.querySelector("[data-library-item]")).not.toBeNull();
      expect(document.querySelector("[data-waiting-row], [data-approval], [data-approve], [data-library-waiting]")).toBeNull();
      expect(document.body.textContent).not.toMatch(/approve|start without/i);
    }
    expect(asked).not.toContain("library_waiting");
  });

  it("asks nothing at a start", async () => {
    expect(await askBeforeStart({ projectId: "p1", program: "claude" })).toBe("start");
    expect(asked).not.toContain("library_waiting");
  });
});
