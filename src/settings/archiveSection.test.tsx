// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { answerConfirm } from "@/components/confirm";
import { shellStore } from "@/engine/roster";
import ArchiveSection from "./sections/ArchiveSection";

const chat = (id: string, title: string, projectId: string) => ({ id, title, projectId, branch: null, archivedAt: "2026-12-28T10:00:00Z" });
const all = [chat("t1", "Redirect loop on sign-in", "p1"), chat("t2", "Invoice export plan", "p1"), chat("t3", "Landing page copy", "p2")];
let listed: typeof all = [];
const changes: [string[], string][] = [];
const acts: string[] = [];

vi.mock("@/engine/manage/live", () => {
  const listeners = new Set<() => void>();
  let view = {};
  return {
    loadArchive: async () => undefined,
    archivedChats: () => listed,
    chatChanges: {
      subscribe: (listener: () => void) => (listeners.add(listener), () => listeners.delete(listener)),
      view: () => view,
      change: async (ids: string[], change: { type: string }) => {
        changes.push([ids, change.type]);
        listed = listed.filter((one) => !ids.includes(one.id));
        view = {};
        for (const listener of listeners) listener();
        return { done: ids, refused: [] };
      },
    },
  };
});
vi.mock("@/engine/link", () => ({ engineLink: { want: () => undefined, onChange: () => () => undefined, connection: {} } }));
// The second chat's card still stands on its canvas.
vi.mock("@/engine/archivedCards", () => ({
  standingCards: async (ids: string[]) => ids.filter((id) => id === "t2" && !acts.includes("close n2")).map(() => ({ threadId: "t2", nodeId: "n2" })),
  bringCardsBack: async (ids: string[]) => void acts.push(`back ${ids.join()}`),
}));
vi.mock("@/chat/closeCards", () => ({ closeCards: (nodes: string[]) => void acts.push(`close ${nodes.join()}`), closeCardsOf: async (ids: string[]) => void acts.push(`closeOf ${ids.join()}`) }));

let root: Root;
const press = (label: string) => act(async () => void document.querySelector<HTMLElement>(`[aria-label="${label}"]`)!.click());

beforeEach(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  listed = [...all];
  changes.length = acts.length = 0;
  shellStore.setState({ shell: { ...shellStore.getState().shell, projects: { p1: { id: "p1", title: "example-project", workspaceRoot: "" }, p2: { id: "p2", title: "example-site", workspaceRoot: "" } } } });
  document.body.innerHTML = "<div></div>";
  root = createRoot(document.body.firstElementChild!);
  await act(async () => root.render(<ArchiveSection />));
});
afterEach(() => act(() => root.unmount()));

describe("Settings > Archive", () => {
  it("lists the chats by project, and takes one out with its card", async () => {
    expect([...document.querySelectorAll("h4")].map((h) => h.textContent)).toEqual(["example-project2", "example-site1"]);
    await press("Take Redirect loop on sign-in out of the archive");
    expect(changes).toEqual([[["t1"], "unarchive"]]);
    expect(acts).toEqual(["back t1"]);
    expect(document.querySelectorAll("[data-archived]")).toHaveLength(2);
  });

  it("offers Close while a card stands, then Delete, which asks first", async () => {
    expect(document.querySelector('[aria-label="Delete Invoice export plan"]')).toBeNull();
    await press("Close the card of Invoice export plan");
    expect(acts).toEqual(["close n2"]);
    await press("Delete Invoice export plan");
    expect(changes).toEqual([]);
    await act(async () => answerConfirm(true));
    expect(changes).toEqual([[["t2"], "delete"]]);
    expect(acts).toContain("closeOf t2");
  });

  it("says that nothing is archived", async () => {
    for (const title of ["Redirect loop on sign-in", "Invoice export plan", "Landing page copy"]) await press(`Take ${title} out of the archive`);
    expect(document.querySelector("[data-empty-pane]")!.textContent).toContain("Nothing is archived");
  });
});
