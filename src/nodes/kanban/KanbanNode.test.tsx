// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { mockIPC } from "@tauri-apps/api/mocks";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { canvasStore } from "@/canvas/canvasStore";
import { createNodeElement } from "@/canvas/nodeElement";
import { dueOf, isoDate } from "@/kanban/board";
import { sendCardToTerminal } from "@/kanban/dropOnTerminal";
import type { KanbanPayload } from "@/nodes/types";
import { nodesStore } from "@/store/nodes";
import { uiStore } from "@/store/ui";
import { blend, contrast } from "@/theme/colorMath";
import { cssBlock, readSource } from "@/theme/cssBlocks";
import { kanbanWidth } from "@/kanban/width";
import { KanbanNode } from "./KanbanNode";

vi.mock("@excalidraw/excalidraw", () => ({}));
vi.mock("@/kanban/dropOnTerminal", () => ({ endCardDrag: vi.fn(), startCardDrag: vi.fn(), sendCardToTerminal: vi.fn(() => Promise.resolve(true)) }));
const opened = vi.hoisted(() => vi.fn(() => Promise.resolve()));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: opened }));
const github = vi.hoisted(() => ({ syncBoard: vi.fn(() => Promise.resolve(true)), createIssueForCard: vi.fn(() => Promise.resolve(true)) }));
vi.mock("@/kanban/github", async (importOriginal) => ({ ...(await importOriginal<object>()), ...github }));
const toast = vi.hoisted(() => Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn(), info: vi.fn() }));
vi.mock("sonner", () => ({ toast }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** Types into a React-controlled field, a one-line one or the notes. */
function type(field: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const prototype = field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(prototype, "value")!.set!.call(field, value);
  field.dispatchEvent(new Event("input", { bubbles: true }));
}

const button = (text: string) => [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === text)!;

it("shows its columns with their counts, and adds a card through the dialog (issue #29)", async () => {
  mockIPC(() => undefined);
  await nodesStore.getState().create("board", {
    workspaceId: "w1",
    kind: "kanban",
    payload: {
      columns: [
        { id: "todo", title: "À faire", cardIds: ["c1"] },
        { id: "done", title: "Fait", cardIds: [] },
      ],
      cards: { c1: { id: "c1", title: "Écrire le test", notes: "", priority: "high" } },
    },
  });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<KanbanNode nodeId="board" />));

  const columns = [...host.querySelectorAll("[data-column-id]")];
  expect(columns.map((c) => c.querySelector("h3")!.textContent)).toEqual(["À faire", "Fait"]);
  expect(columns.map((c) => c.querySelector('[data-testid="column-count"]')!.textContent)).toEqual(["1", "0"]);
  expect(host.querySelector('[data-card-id="c1"]')!.textContent).toContain("Écrire le test");
  // The header's count: its figure in the mono face, its word in the interface's (components/Figures).
  expect([...host.querySelectorAll("header .font-mono")].map((each) => each.textContent)).toEqual(["1"]);

  const add = columns[1].querySelector<HTMLButtonElement>("button[data-new-card]")!;
  expect(add.textContent).toBe("New card");
  // The column's buttons name themselves in their text or in the app's hint, never a native title.
  for (const control of columns[1].querySelectorAll("button")) expect(control.hasAttribute("title")).toBe(false);
  await act(async () => add.click());
  const dialog = document.querySelector('[role="dialog"]')!;
  // One way out, the footer's Cancel; and every choice pill, due date or priority, is one height.
  expect(dialog.querySelector('[data-slot="dialog-close"]')).toBeNull();
  expect(button("Cancel").getAttribute("data-variant")).toBe("ghost");
  const pills = [...dialog.querySelectorAll('[data-slot="toggle-group-item"]')];
  expect(pills).toHaveLength(8);
  for (const pill of pills) expect(pill.className).toMatch(/\bh-7\b/);
  const title = document.querySelector<HTMLInputElement>("#kanban-card-title")!;
  await act(async () => type(title, "Relire la PR"));
  await act(async () => button("High").click());
  await act(async () => button("Save").click());

  const record = nodesStore.getState().nodes.board;
  if (record?.kind !== "kanban") throw new Error("not a kanban");
  const done = record.payload.columns.find((c) => c.id === "done")!;
  expect(done.cardIds).toHaveLength(1);
  expect(record.payload.cards[done.cardIds[0]]).toMatchObject({ title: "Relire la PR", notes: "", priority: "high" });
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(host.querySelectorAll('[data-column-id="done"] [data-card-id]')).toHaveLength(1);

  await act(async () => root.unmount());
  document.body.replaceChildren();
});

it("names a board in its header: an agent's by the name it gave it (open_board), the user's \"Kanban\"", async () => {
  mockIPC(() => undefined);
  const columns = [{ id: "todo", title: "To do", cardIds: [] }];
  await nodesStore.getState().create("named", { workspaceId: "w1", kind: "kanban", payload: { title: "Issues to fix", columns, cards: {} } });
  await nodesStore.getState().create("plain", { workspaceId: "w1", kind: "kanban", payload: { columns, cards: {} } });
  const host = document.createElement("div");
  const root = createRoot(host);
  const header = () => host.querySelector("header > span")!.textContent;
  await act(async () => root.render(<KanbanNode nodeId="named" />));
  expect(header()).toBe("Issues to fix");
  await act(async () => root.render(<KanbanNode nodeId="plain" />));
  expect(header()).toBe("Kanban");
  await act(async () => root.unmount());
});

it("renders nothing for a node that is not a board", async () => {
  mockIPC(() => undefined);
  await nodesStore.getState().create("chef", { workspaceId: "w1", kind: "fleet", payload: { name: "Chef" } });
  const host = document.createElement("div");
  const root = createRoot(host);
  await act(async () => root.render(<KanbanNode nodeId="chef" />));
  expect(host.innerHTML).toBe("");
  await act(async () => root.unmount());
});

it("opens a linked card's issue from the card's menu, its chip a plain tag, and syncs a linked board (issue #29, audit P2 #14)", async () => {
  mockIPC(() => undefined);
  const url = "https://github.com/o/r/issues/7";
  await nodesStore.getState().create("linked", {
    workspaceId: "w1",
    kind: "kanban",
    payload: {
      columns: [{ id: "todo", title: "À faire", cardIds: ["c1"] }],
      cards: { c1: { id: "c1", title: "Bug", notes: "", priority: "none", github: { repo: "o/r", number: 7, url, state: "open" } } },
      github: { repo: "o/r" },
    },
  });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<KanbanNode nodeId="linked" />));

  // No 20 px button inside the card's own click target: the chip is a tag, with its hint, never a native title.
  const chip = host.querySelector<HTMLElement>('[data-card-id="c1"] [data-issue="7"]')!;
  expect(chip.textContent).toBe("#7");
  expect(chip.closest("button")).toBeNull();
  expect(chip.hasAttribute("title")).toBe(false);
  expect([...host.querySelectorAll('[data-card-id="c1"] button')].map((b) => b.getAttribute("aria-label") ?? b.textContent)).toEqual(["Bug", "Card actions"]);
  const trigger = host.querySelector<HTMLButtonElement>('[data-card-id="c1"] button[aria-label="Card actions"]')!;
  await act(async () => press(trigger, "Enter"));
  const open = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((i) => i.textContent === "Open the issue on GitHub")!;
  await act(async () => open.click());
  expect(opened).toHaveBeenCalledWith(url);
  // The menu opens the issue, not the card's dialog.
  expect(document.querySelector('[role="dialog"]')).toBeNull();

  await act(async () => button("Sync").click());
  expect(github.syncBoard).toHaveBeenCalledWith("linked");

  await act(async () => root.unmount());
  document.body.replaceChildren();
});

it("tints the column a dragged card would land in, and clears the drag on every dragend", async () => {
  mockIPC(() => undefined);
  const { endCardDrag } = await import("@/kanban/dropOnTerminal");
  await nodesStore.getState().create("drag-board", {
    workspaceId: "w1",
    kind: "kanban",
    payload: {
      columns: [
        { id: "todo", title: "To do", cardIds: ["c1"] },
        { id: "done", title: "Done", cardIds: [] },
      ],
      cards: { c1: { id: "c1", title: "Drag me", notes: "", priority: "none" } },
    },
  });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<KanbanNode nodeId="drag-board" />));
  const data: Record<string, string> = {};
  const transfer = { types: [] as string[], setData: (k: string, v: string) => ((data[k] = v), transfer.types.push(k)), dropEffect: "none", effectAllowed: "all" };
  const fire = (target: Element, type: string) => {
    const event = new Event(type, { bubbles: true, cancelable: true });
    Object.defineProperties(event, { dataTransfer: { value: transfer }, clientX: { value: 10 }, clientY: { value: 10 } });
    target.dispatchEvent(event);
  };
  const card = host.querySelector('[data-card-id="c1"]')!;
  expect(card.className).toContain("active:cursor-grabbing");
  const column = (id: string) => host.querySelector(`[data-column-id="${id}"]`)!;
  await act(async () => fire(card, "dragstart"));
  await act(async () => fire(column("done"), "dragover"));
  expect(column("done").hasAttribute("data-drop-target")).toBe(true);
  expect(column("todo").hasAttribute("data-drop-target")).toBe(false);
  expect(column("done").className).toContain("data-drop-target:bg-dp-hover");
  // The line stands in the gap there is: it takes its own height back, and no card moves for it.
  expect(column("done").querySelector("[data-drop-line]")?.className).toContain("-mb-0.5");
  // The strip of columns takes the keyboard when it scrolls: it rings as every other stop, not with the browser's line.
  expect(column("done").parentElement!.className).toContain("focus-visible:ring-dp-accent/70");
  // No fade on the tint: it follows the pointer.
  expect(column("done").className).not.toMatch(/transition/);
  await act(async () => fire(host.querySelector('[data-card-id="c1"]')!, "dragend"));
  expect(column("done").hasAttribute("data-drop-target")).toBe(false);
  expect(endCardDrag).toHaveBeenCalled();
  await act(async () => root.unmount());
  document.body.replaceChildren();
});

/** A key pressed on `target` the way the webview sends it: a native keydown that bubbles and can be cancelled. */
function press(target: Element, key: string, init: KeyboardEventInit = {}) {
  const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init });
  target.dispatchEvent(event);
  return event;
}

async function mountBoard(id: string, columns: { id: string; title: string; cardIds: string[] }[]) {
  mockIPC(() => undefined);
  const titles: Record<string, string> = { c1: "Write the test", c2: "Review the PR" };
  const cards = Object.fromEntries(columns.flatMap((c) => c.cardIds).map((cardId) => [cardId, { id: cardId, title: titles[cardId] ?? cardId, notes: "", priority: "none" as const }]));
  await nodesStore.getState().create(id, { workspaceId: "w1", kind: "kanban", payload: { columns, cards } });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<KanbanNode nodeId={id} />));
  const columnOf = (cardId: string) => {
    const record = nodesStore.getState().nodes[id];
    return record?.kind === "kanban" ? record.payload.columns.find((c) => c.cardIds.includes(cardId)) : undefined;
  };
  const cardButton = (cardId: string) => host.querySelector<HTMLButtonElement>(`[data-card-id="${cardId}"] [data-card-open]`)!;
  const unmount = async () => {
    await act(async () => root.unmount());
    document.body.replaceChildren();
  };
  return { host, columnOf, cardButton, unmount };
}

it("opens a card from the keyboard: its title is a real button, Enter and Space open it, and its keys stay off the canvas (P1-7)", async () => {
  const view = await mountBoard("keys-board", [{ id: "todo", title: "To do", cardIds: ["c1"] }]);
  const canvasKeys = vi.fn();
  view.host.addEventListener("keydown", canvasKeys);
  const open = view.cardButton("c1");
  expect(open.tagName).toBe("BUTTON");
  expect(open.textContent).toBe("Write the test");
  // The card no longer is a "button" holding other buttons; its ring follows its button's keyboard focus.
  const card = view.host.querySelector('[data-card-id="c1"]')!;
  expect(card.getAttribute("role")).toBeNull();
  expect(card.className).toContain("has-[[data-card-open]:focus-visible]:ring-dp-accent/70");
  open.focus();
  const enter = await act(async () => press(open, "Enter"));
  expect(enter.defaultPrevented).toBe(true);
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain("Edit the card");
  expect(canvasKeys).not.toHaveBeenCalled();
  await act(async () => button("Cancel").click());
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  await act(async () => press(open, " "));
  expect(document.querySelector('[role="dialog"]')).not.toBeNull();
  await act(async () => button("Cancel").click());
  await view.unmount();
});

it("moves a card a column or a place with Alt and the arrows, keeps the keyboard on it and says where it went (P1-7)", async () => {
  const view = await mountBoard("step-board", [
    { id: "todo", title: "To do", cardIds: ["c1", "c2"] },
    { id: "doing", title: "Doing", cardIds: [] },
    { id: "done", title: "Done", cardIds: [] },
  ]);
  const status = () => view.host.querySelector('[role="status"]')!.textContent;
  view.cardButton("c1").focus();
  // A plain arrow is not a move.
  await act(async () => press(view.cardButton("c1"), "ArrowRight"));
  expect(view.columnOf("c1")?.id).toBe("todo");

  const right = await act(async () => press(view.cardButton("c1"), "ArrowRight", { altKey: true }));
  // Alt+Left and Alt+Right are the webview's Back and Forward too.
  expect(right.defaultPrevented).toBe(true);
  expect(view.columnOf("c1")?.id).toBe("doing");
  // The card was mounted again in its new column: the keyboard is back on it there.
  expect(view.host.querySelector('[data-column-id="doing"] [data-card-id="c1"]')).not.toBeNull();
  expect(document.activeElement).toBe(view.cardButton("c1"));
  expect(status()).toBe("Moved to Doing, 1 of 1");

  // Twice in a row, from where the first move left the focus.
  await act(async () => press(document.activeElement!, "ArrowRight", { altKey: true }));
  expect(view.columnOf("c1")?.id).toBe("done");
  expect(document.activeElement).toBe(view.cardButton("c1"));
  // The last column has no right: nothing moves.
  await act(async () => press(document.activeElement!, "ArrowRight", { altKey: true }));
  expect(view.columnOf("c1")?.id).toBe("done");
  await act(async () => press(document.activeElement!, "ArrowLeft", { altKey: true }));
  await act(async () => press(document.activeElement!, "ArrowLeft", { altKey: true }));
  // Back in its first column, at its end.
  expect(view.columnOf("c1")?.cardIds).toEqual(["c2", "c1"]);
  expect(status()).toBe("Moved to To do, 2 of 2");
  expect(document.activeElement).toBe(view.cardButton("c1"));

  await act(async () => press(document.activeElement!, "ArrowUp", { altKey: true }));
  expect(view.columnOf("c1")?.cardIds).toEqual(["c1", "c2"]);
  expect(status()).toBe("Moved to To do, 1 of 2");
  expect(document.activeElement).toBe(view.cardButton("c1"));
  await act(async () => press(document.activeElement!, "ArrowDown", { altKey: true }));
  expect(view.columnOf("c1")?.cardIds).toEqual(["c2", "c1"]);
  expect(document.activeElement).toBe(view.cardButton("c1"));
  // A move never opens the card.
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  await view.unmount();
});

it("moves a card and sends it to a terminal from its menu, without a drag and without opening it (P1-7, WCAG 2.5.7)", async () => {
  const view = await mountBoard("menu-board", [
    { id: "todo", title: "To do", cardIds: ["c1", "c2"] },
    { id: "done", title: "Done", cardIds: [] },
  ]);
  const terminal = { ...createNodeElement("terminal", { x: 0, y: 0 }), id: "batman" } as unknown as ExcalidrawElement;
  await nodesStore.getState().create("batman", {
    workspaceId: "w1",
    kind: "terminal",
    payload: { title: "Batman", name: "Batman", agent: "claude", cwd: "C:/code", shell: "default", command: "" },
  });
  canvasStore.setState({ api: { getSceneElements: () => [terminal], getSceneElementsIncludingDeleted: () => [terminal] } as never });
  const items = () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
  const item = (text: string) => items().find((i) => i.textContent?.startsWith(text))!;
  const subItems = () => [...document.querySelectorAll<HTMLElement>('[data-slot="dropdown-menu-sub-content"] [role="menuitem"]')];
  const openMenu = async (cardId: string) => {
    const trigger = view.host.querySelector<HTMLButtonElement>(`[data-card-id="${cardId}"] button[aria-label="Card actions"]`)!;
    // The keyboard opens it from its own button, which Tab reaches after the card's.
    await act(async () => press(trigger, "Enter"));
  };

  await openMenu("c1");
  expect(items().map((i) => i.textContent)).toEqual(["Move to", "Move upAlt+↑", "Move downAlt+↓", "Send to"]);
  // The first card cannot go up, and its row says why.
  expect(item("Move up").hasAttribute("data-disabled")).toBe(true);
  await act(async () => item("Move up").parentElement!.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerType: "mouse" })));
  await act(async () => new Promise((resolve) => setTimeout(resolve, 450)));
  expect(document.querySelector('[role="tooltip"]')?.textContent).toBe("Already first in its column");
  await act(async () => press(item("Move to"), "ArrowRight"));
  // The other columns only, the next one with its key.
  expect(subItems().map((i) => i.textContent)).toEqual(["DoneAlt+→"]);
  await act(async () => subItems()[0].click());
  await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
  expect(view.columnOf("c1")?.id).toBe("done");
  // The menu's click bubbled through React to the card: it must not have opened it.
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(document.activeElement).toBe(view.cardButton("c1"));

  await openMenu("c1");
  await act(async () => press(item("Send to"), "ArrowRight"));
  expect(subItems().map((i) => i.textContent)).toEqual(["Batman"]);
  await act(async () => subItems()[0].click());
  expect(sendCardToTerminal).toHaveBeenCalledWith("menu-board", "c1", "batman");
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));

  // With no terminal on the canvas, the submenu says so.
  canvasStore.setState({ api: { getSceneElements: () => [], getSceneElementsIncludingDeleted: () => [] } as never });
  await openMenu("c2");
  await act(async () => press(item("Send to"), "ArrowRight"));
  expect(subItems().map((i) => i.textContent)).toEqual(["No terminal on this canvas"]);
  expect(subItems()[0].hasAttribute("data-disabled")).toBe(true);
  canvasStore.setState({ api: null });
  await view.unmount();
});

it("takes back a deleted column, with its cards, from the toast, where it was (audit P2 #42)", async () => {
  toast.success.mockClear();
  const view = await mountBoard("undo-column", [
    { id: "todo", title: "To do", cardIds: ["c1"] },
    { id: "doing", title: "Doing", cardIds: ["c2"] },
    { id: "done", title: "Done", cardIds: [] },
  ]);
  const before = nodesStore.getState().nodes["undo-column"];
  const menu = view.host.querySelector<HTMLButtonElement>('button[aria-label="Doing column menu"]')!;
  await act(async () => press(menu, "Enter"));
  const remove = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((i) => i.textContent === "Delete the column")!;
  await act(async () => remove.click());
  const board = () => {
    const record = nodesStore.getState().nodes["undo-column"];
    return record?.kind === "kanban" ? record.payload : undefined;
  };
  expect(board()?.columns.map((c) => c.id)).toEqual(["todo", "done"]);
  expect(board()?.cards.c2).toBeUndefined();
  expect(toast.success).toHaveBeenCalledTimes(1);
  const [message, options] = toast.success.mock.calls[0] as unknown as [string, { description?: string; action: { label: string; onClick: () => void } }];
  expect(message).toBe("Column “Doing” deleted");
  expect(options.description).toBe("With its 1 card");
  expect(options.action.label).toBe("Undo");
  await act(async () => options.action.onClick());
  expect(board()).toEqual(before?.kind === "kanban" ? before.payload : undefined);
  // A second click on Undo changes nothing.
  await act(async () => options.action.onClick());
  expect(board()?.columns.map((c) => c.id)).toEqual(["todo", "doing", "done"]);
  await view.unmount();
});

it("takes back a deleted card from the toast, at its place in its column (audit P2 #42)", async () => {
  toast.success.mockClear();
  const view = await mountBoard("undo-card", [{ id: "todo", title: "To do", cardIds: ["c1", "c2"] }]);
  await act(async () => press(view.cardButton("c1"), "Enter"));
  await act(async () => button("Delete").click());
  expect(view.columnOf("c2")?.cardIds).toEqual(["c2"]);
  const [message, options] = toast.success.mock.calls[0] as unknown as [string, { action: { label: string; onClick: () => void } }];
  expect(message).toBe("Card “Write the test” deleted");
  await act(async () => options.action.onClick());
  expect(view.columnOf("c1")?.cardIds).toEqual(["c1", "c2"]);
  expect(view.host.querySelector('[data-card-id="c1"]')?.textContent).toContain("Write the test");
  await view.unmount();
});

it("marks a priority with bars in the chip's ink, not a status-coloured dot, on the card and in the dialog (audit P2 #56)", async () => {
  mockIPC(() => undefined);
  await nodesStore.getState().create("prio", {
    workspaceId: "w1",
    kind: "kanban",
    payload: { columns: [{ id: "todo", title: "To do", cardIds: ["c1"] }], cards: { c1: { id: "c1", title: "Ship", notes: "", priority: "medium" } } },
  });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<KanbanNode nodeId="prio" />));
  const chip = host.querySelector<HTMLElement>('[data-priority="medium"]')!;
  expect(chip.textContent).toBe("Medium");
  expect(chip.querySelector("svg[data-priority-mark]")).not.toBeNull();
  expect(chip.querySelector(".rounded-full")).toBeNull();
  expect(chip.innerHTML).not.toMatch(/--dp-(ok|wait|danger)/);
  await act(async () => press(host.querySelector('[data-card-open]')!, "Enter"));
  const pills = [...document.querySelectorAll<HTMLElement>('[role="dialog"] [data-slot="toggle-group-item"]')].filter((p) => ["Low", "Medium", "High"].includes(p.textContent ?? ""));
  expect(pills).toHaveLength(3);
  for (const pill of pills) {
    expect(pill.querySelector("svg[data-priority-mark]")).not.toBeNull();
    expect(pill.innerHTML).not.toMatch(/rounded-full|--dp-(ok|wait|danger)/);
  }
  await act(async () => button("Cancel").click());
  await act(async () => root.unmount());
  document.body.replaceChildren();
});

it("tags a typed task's card by its role, hairline, its phase and preset in the hint; the notes are the brief alone (audit 3 F-15)", async () => {
  mockIPC(() => undefined);
  await nodesStore.getState().create("typed", {
    workspaceId: "w1",
    kind: "kanban",
    payload: {
      columns: [{ id: "todo", title: "To do", cardIds: ["c1", "c2", "c3"] }],
      cards: {
        c1: { id: "c1", title: "Fix ACME-102", notes: "A failing test for ACME-102, then the smallest fix", priority: "none", role: "Fixer", facts: "Fix phase" },
        c2: { id: "c2", title: "Kit only", notes: "", priority: "none", facts: "Frontend preset" },
        c3: { id: "c3", title: "Plain", notes: "Nothing typed", priority: "none" },
      },
    },
  });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<KanbanNode nodeId="typed" />));
  const tags = [...host.querySelectorAll<HTMLElement>("[data-role-tag]")];
  // The role, said once, a hairline tag; a task with a preset and no role is tagged by its kit; a plain card has none.
  expect(tags.map((tag) => tag.textContent)).toEqual(["Fixer", "Frontend preset"]);
  expect(tags[0].className).toContain("border-dp-line");
  expect(host.textContent).toContain("A failing test for ACME-102, then the smallest fix");
  expect(host.textContent).not.toContain("Role:");
  await act(async () => root.unmount());
  document.body.replaceChildren();
});

it("writes the overdue and agent-alert chips in the text ink, the danger on their icons, at 4.5:1 in every palette (audit P2 #22)", async () => {
  mockIPC(() => undefined);
  await nodesStore.getState().create("alerts", {
    workspaceId: "w1",
    kind: "kanban",
    payload: {
      columns: [{ id: "todo", title: "To do", cardIds: ["c1", "c2"] }],
      cards: {
        c1: { id: "c1", title: "Late", notes: "", priority: "none", due: "2020-01-01", agent: "Batman", agentStatus: "blocked" },
        c2: { id: "c2", title: "Broken", notes: "", priority: "none", agent: "Robin", agentStatus: "failed" },
      },
    },
  });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<KanbanNode nodeId="alerts" />));
  // An overdue card and a failed agent are errors: the danger tint. A blocked agent waits for the user: the wait tint, as its dot does.
  const errors = [host.querySelector<HTMLElement>("[data-overdue]")!, host.querySelector<HTMLElement>('[data-agent-status="failed"]')!];
  for (const chip of errors) {
    expect(chip.className).toContain("bg-dp-danger/15");
    expect(chip.className).toContain("text-dp-text");
    expect(chip.className).not.toContain("text-dp-danger");
    expect(chip.querySelector("svg")!.getAttribute("class")).toContain("text-dp-danger");
  }
  const blocked = host.querySelector<HTMLElement>('[data-agent-status="blocked"]')!;
  expect(blocked.className).toContain("bg-dp-wait/15");
  expect(blocked.className).not.toContain("danger");
  expect(blocked.className).toContain("text-dp-text");
  expect(blocked.querySelector("svg")!.getAttribute("class")).toContain("text-dp-wait");
  expect(blocked.querySelector("svg")!.getAttribute("class")).not.toContain("danger");
  await act(async () => root.unmount());
  document.body.replaceChildren();

  const tokens = readSource("theme/tokens.css");
  const palettes = { calm: ':root[data-palette="calm"]', expressive: ':root, :root[data-palette="expressive"]' };
  for (const [palette, selector] of Object.entries(palettes)) {
    const t = cssBlock(tokens, selector);
    // The chip's tint over the card it sits on.
    const tint = blend(t["--dp-card"], t["--dp-danger"], 0.15);
    expect(contrast(t["--dp-text"], tint), `${palette} text on the danger tint`).toBeGreaterThanOrEqual(4.5);
    expect(contrast(t["--dp-danger"], tint), `${palette} danger icon on its tint`).toBeGreaterThanOrEqual(3);
    const waitTint = blend(t["--dp-card"], t["--dp-wait"], 0.15);
    expect(contrast(t["--dp-text"], waitTint), `${palette} text on the wait tint`).toBeGreaterThanOrEqual(4.5);
    expect(contrast(t["--dp-wait"], waitTint), `${palette} wait icon on its tint`).toBeGreaterThanOrEqual(3);
  }
});

it("checks the GitHub link when a field is left or on Link, not at the first keystroke, and ties each error to its field (audit P2 #13)", async () => {
  mockIPC(() => undefined);
  await nodesStore.getState().create("link-board", {
    workspaceId: "w1",
    kind: "kanban",
    payload: { columns: [{ id: "todo", title: "To do", cardIds: [] }], cards: {}, github: { repo: "o/r" } },
  });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<KanbanNode nodeId="link-board" />));
  await act(async () => press(host.querySelector('button[aria-label="Board menu"]')!, "Enter"));
  const edit = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((i) => i.textContent === "Edit the GitHub link…")!;
  await act(async () => edit.click());
  const repo = document.querySelector<HTMLInputElement>("#kanban-github-repo")!;
  const project = document.querySelector<HTMLInputElement>("#kanban-github-project")!;
  const dialogText = () => document.querySelector('[role="dialog"]')!.textContent;
  // The menu hands the focus back as it closes, and the dialog takes it: let both settle before typing.
  await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
  repo.focus();

  await act(async () => type(repo, "x"));
  // Typing is not an error yet.
  expect(dialogText()).not.toContain("Expected: owner/name");
  expect(repo.hasAttribute("aria-invalid")).toBe(false);
  await act(async () => repo.dispatchEvent(new FocusEvent("focusout", { bubbles: true })));
  expect(repo.getAttribute("aria-invalid")).toBe("true");
  expect(document.getElementById(repo.getAttribute("aria-describedby")!)?.textContent).toBe("Expected: owner/name");
  await act(async () => type(repo, "o/r"));
  expect(repo.hasAttribute("aria-invalid")).toBe(false);

  await act(async () => type(project, "nope"));
  expect(project.hasAttribute("aria-invalid")).toBe(false);
  // Link stays enabled: it says what is wrong and takes the keyboard there.
  const link = button("Link and sync");
  expect(link.disabled).toBe(false);
  await act(async () => link.click());
  expect(project.getAttribute("aria-invalid")).toBe("true");
  expect(document.getElementById(project.getAttribute("aria-describedby")!)?.textContent).toContain("Expected: owner/number");
  expect(document.activeElement).toBe(project);
  expect(document.querySelector('[role="dialog"]')).not.toBeNull();
  expect(github.syncBoard).not.toHaveBeenCalledWith("link-board");

  await act(async () => button("Cancel").click());
  await act(async () => root.unmount());
  document.body.replaceChildren();
});

it("starts the link mode from its menu: a click on an agent or a Fleet then wires it to the board", async () => {
  mockIPC(() => undefined);
  await nodesStore.getState().create("link-agent-board", {
    workspaceId: "w1",
    kind: "kanban",
    payload: { columns: [{ id: "todo", title: "To do", cardIds: [] }], cards: {} },
  });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<KanbanNode nodeId="link-agent-board" />));
  await act(async () => press(host.querySelector('button[aria-label="Board menu"]')!, "Enter"));
  const items = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].map((i) => i.textContent);
  // First, before the GitHub link's entries, which stay as they were.
  expect(items.slice(0, 2)).toEqual(["Link an agent…", "Link to GitHub…"]);
  const link = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((i) => i.textContent === "Link an agent…")!;
  expect(uiStore.getState().linking).toBeNull();
  await act(async () => link.click());
  // The mode starts as the menu closes, so that its list can take the keyboard the menu held.
  await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
  expect(uiStore.getState().linking).toBe("link-agent-board");
  uiStore.setState({ linking: null });
  await act(async () => root.unmount());
  document.body.replaceChildren();
});

/** A board with the given payload, mounted; `board()` reads it back from the store. */
async function mountPayload(id: string, payload: KanbanPayload) {
  mockIPC(() => undefined);
  await nodesStore.getState().create(id, { workspaceId: "w1", kind: "kanban", payload });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<KanbanNode nodeId={id} />));
  const board = () => {
    const record = nodesStore.getState().nodes[id];
    if (record?.kind !== "kanban") throw new Error("not a kanban");
    return record.payload;
  };
  const card = (cardId: string) => host.querySelector<HTMLElement>(`[data-card-id="${cardId}"]`)!;
  const openCard = (cardId: string) => act(async () => press(card(cardId).querySelector("[data-card-open]")!, "Enter"));
  const unmount = async () => {
    await act(async () => root.unmount());
    document.body.replaceChildren();
  };
  return { host, board, card, openCard, unmount };
}

const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
const titleField = () => document.querySelector<HTMLInputElement>("#kanban-card-title")!;
const notesField = () => document.querySelector<HTMLTextAreaElement>("#kanban-card-notes")!;
const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 0)));

it("reads a card as its title, its notes, then its facts, and keeps a long title or a long link inside it", async () => {
  const view = await mountPayload("card-order", {
    columns: [{ id: "todo", title: "To do", cardIds: ["c1"] }],
    cards: { c1: { id: "c1", title: "A title", notes: "https://example.com/a-very-long-link", priority: "low" } },
  });
  const card = view.card("c1");
  const title = card.querySelector("[data-card-open]")!;
  const notes = card.querySelector("p")!;
  const meta = card.querySelector("[data-card-meta]")!;
  // In the document's order: the words, then the chips.
  expect(title.compareDocumentPosition(notes) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(notes.compareDocumentPosition(meta) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  // A pasted paragraph stops at three lines; a link with no space wraps instead of being cut by the card.
  expect(title.querySelector("span")!.className).toContain("line-clamp-3");
  expect(title.textContent).toBe("A title");
  expect(notes.className).toContain("line-clamp-2");
  expect(notes.className).toContain("break-words");
  await view.unmount();
});

it("says a due date in words when it is today or tomorrow, with its year when it is another one, and overdue to a screen reader", async () => {
  const now = new Date();
  const nextYear = isoDate(new Date(now.getFullYear() + 1, 2, 9));
  const lastYear = isoDate(new Date(now.getFullYear() - 1, 2, 9));
  const cards = { today: dueOf("today"), tomorrow: dueOf("tomorrow"), far: nextYear, late: lastYear };
  const view = await mountPayload("card-due", {
    columns: [{ id: "todo", title: "To do", cardIds: Object.keys(cards) }],
    cards: Object.fromEntries(Object.entries(cards).map(([id, due]) => [id, { id, title: id, notes: "", priority: "none" as const, due }])),
  });
  const chip = (id: string) => view.card(id).querySelector<HTMLElement>("[data-due]")!;
  expect(chip("today").textContent).toBe("Today");
  expect(chip("today").dataset.due).toBe("today");
  // Today is a step up in ink, not an alert.
  expect(chip("today").className).toContain("text-dp-text");
  expect(chip("today").className).not.toMatch(/text-dp-text-2|dp-danger/);
  expect(chip("tomorrow").textContent).toBe("Tomorrow");
  expect(chip("tomorrow").className).toContain("text-dp-text-2");
  expect(chip("far").textContent).toBe(`9 Mar ${now.getFullYear() + 1}`);
  // The word, not only the tint and the pointer's hint.
  expect(chip("late").dataset.due).toBe("overdue");
  expect(chip("late").querySelector(".sr-only")!.textContent).toBe("Overdue:");
  expect(chip("late").textContent).toBe(`Overdue:9 Mar ${now.getFullYear() - 1}`);
  expect(chip("today").querySelector(".sr-only")).toBeNull();
  await view.unmount();
});

it("writes a blocked or failed agent in a word on its chip, and a high priority in the full ink", async () => {
  const view = await mountPayload("card-agent", {
    columns: [{ id: "todo", title: "To do", cardIds: ["c1", "c2", "c3"] }],
    cards: {
      c1: { id: "c1", title: "One", notes: "", priority: "high", agent: "Batman", agentStatus: "blocked" },
      c2: { id: "c2", title: "Two", notes: "", priority: "low", agent: "Robin", agentStatus: "failed" },
      c3: { id: "c3", title: "Three", notes: "", priority: "none", agent: "Alfred" },
    },
  });
  const agent = (id: string) => view.card(id).querySelector<HTMLElement>("[data-card-meta] > :last-child")!;
  expect(agent("c1").textContent).toBe("Batman· Blocked");
  expect(agent("c2").textContent).toBe("Robin· Failed");
  // A name no agent is known by claims no work: a quiet ground, not the tint of one at work.
  expect(agent("c3").textContent).toBe("Alfred");
  expect(agent("c3").className).toContain("bg-dp-surface");
  // A long name gives way; the word after it does not.
  expect(agent("c1").querySelector(".truncate")!.textContent).toBe("Batman");
  expect(view.card("c1").querySelector('[data-priority="high"]')!.className).toMatch(/\btext-dp-text\b(?!-)/);
  expect(view.card("c2").querySelector('[data-priority="low"]')!.className).toContain("text-dp-text-2");
  await view.unmount();
});

it("gives a column one way to add a card, kept in view under its cards, and draws an empty column as a dashed well", async () => {
  const view = await mountPayload("column-add", {
    columns: [
      { id: "todo", title: "To do", cardIds: ["c1"] },
      { id: "done", title: "Done", cardIds: [] },
    ],
    cards: { c1: { id: "c1", title: "One", notes: "", priority: "none" } },
  });
  const column = (id: string) => view.host.querySelector<HTMLElement>(`[data-column-id="${id}"]`)!;
  for (const id of ["todo", "done"]) {
    const adds = [...column(id).querySelectorAll("button")].filter((b) => b.getAttribute("aria-label") === "New card" || b.textContent === "New card");
    expect(adds).toHaveLength(1);
    // Outside the list that scrolls: many cards never push it out of view.
    expect(adds[0].closest(".overflow-y-auto")).toBeNull();
  }
  // The cards' list is as tall as its cards (no flex-1), so the button follows the last card.
  const list = view.card("c1").closest(".overflow-y-auto")!;
  expect(list.className).not.toMatch(/\bflex-1\b/);
  expect(list.className).toContain("min-h-0");
  expect(column("todo").querySelector("[data-new-card]")!.getAttribute("data-variant")).toBe("ghost");
  const well = column("done").querySelector("[data-new-card]")!;
  expect(well.getAttribute("data-variant")).toBe("outline");
  expect(well.className).toContain("border-dashed");
  // A region a screen reader can name.
  expect(column("done").getAttribute("aria-label")).toBe("Done");
  await act(async () => (well as HTMLButtonElement).click());
  expect(dialog()?.textContent).toContain("New card in Done");
  await act(async () => button("Cancel").click());
  await view.unmount();
});

it("keeps Save enabled without a title: it says what is missing under the field and takes the keyboard there", async () => {
  const view = await mountPayload("dialog-title", { columns: [{ id: "todo", title: "To do", cardIds: [] }], cards: {} });
  await act(async () => view.host.querySelector<HTMLButtonElement>("[data-new-card]")!.click());
  const save = button("Save");
  expect(save.disabled).toBe(false);
  expect(titleField().getAttribute("aria-required")).toBe("true");
  expect(titleField().hasAttribute("aria-invalid")).toBe(false);
  button("Cancel").focus();
  await act(async () => save.click());
  expect(dialog()).not.toBeNull();
  expect(view.board().columns[0].cardIds).toEqual([]);
  expect(titleField().getAttribute("aria-invalid")).toBe("true");
  expect(document.getElementById(titleField().getAttribute("aria-describedby")!)?.textContent).toBe("A card needs a title");
  expect(document.activeElement).toBe(titleField());
  // Spaces are not a title; a letter is, and the error goes at once.
  await act(async () => type(titleField(), "   "));
  expect(titleField().getAttribute("aria-invalid")).toBe("true");
  await act(async () => type(titleField(), "Ship it"));
  expect(titleField().hasAttribute("aria-invalid")).toBe(false);
  expect(dialog()!.textContent).not.toContain("A card needs a title");
  await act(async () => save.click());
  expect(dialog()).toBeNull();
  expect(Object.values(view.board().cards).map((c) => c.title)).toEqual(["Ship it"]);
  await view.unmount();
});

it("saves from the notes with Ctrl+Enter or Cmd+Enter, where Enter alone adds a line, through the same check as Save", async () => {
  const view = await mountPayload("dialog-keys", {
    columns: [{ id: "todo", title: "To do", cardIds: ["c1"] }],
    cards: { c1: { id: "c1", title: "Write", notes: "", priority: "none" } },
  });
  await view.openCard("c1");
  await act(async () => type(notesField(), "First line"));
  // Enter belongs to the notes.
  const enter = await act(async () => press(notesField(), "Enter"));
  expect(enter.defaultPrevented).toBe(false);
  expect(dialog()).not.toBeNull();
  expect(view.board().cards.c1.notes).toBe("");
  const save = await act(async () => press(notesField(), "Enter", { ctrlKey: true }));
  expect(save.defaultPrevented).toBe(true);
  expect(dialog()).toBeNull();
  expect(view.board().cards.c1.notes).toBe("First line");

  // Cmd+Enter too, and an empty title stops it like the button.
  await view.openCard("c1");
  await act(async () => type(titleField(), ""));
  await act(async () => press(notesField(), "Enter", { metaKey: true }));
  expect(dialog()).not.toBeNull();
  expect(titleField().getAttribute("aria-invalid")).toBe("true");
  expect(document.activeElement).toBe(titleField());
  expect(view.board().cards.c1.title).toBe("Write");
  await act(async () => type(titleField(), "Rewrite"));
  await act(async () => press(titleField(), "Enter", { metaKey: true }));
  expect(dialog()).toBeNull();
  expect(view.board().cards.c1.title).toBe("Rewrite");
  await view.unmount();
});

it("closes on a click beside the dialog only while nothing was typed: a stray click does not cost the notes, Cancel still discards", async () => {
  const view = await mountPayload("dialog-scrim", {
    columns: [{ id: "todo", title: "To do", cardIds: ["c1"] }],
    cards: { c1: { id: "c1", title: "Write", notes: "", priority: "none" } },
  });
  const clickBeside = async () => {
    // The dialog starts listening for outside clicks a tick after it opens.
    await settle();
    const overlay = document.querySelector('[data-slot="dialog-overlay"]')!;
    // A whole click, as the pointer makes it: the dialog answers a left press once its click has come.
    for (const event of ["pointerdown", "mousedown", "pointerup", "mouseup", "click"]) {
      await act(async () => overlay.dispatchEvent(new MouseEvent(event, { bubbles: true, cancelable: true, button: 0 })));
    }
    await settle();
  };
  await view.openCard("c1");
  await clickBeside();
  expect(dialog()).toBeNull();

  await view.openCard("c1");
  await act(async () => type(notesField(), "Half a thought"));
  await clickBeside();
  expect(dialog()).not.toBeNull();
  expect(notesField().value).toBe("Half a thought");
  // Typed back to what it was, there is nothing to lose again.
  await act(async () => type(notesField(), ""));
  await act(async () => type(notesField(), "Half a thought"));
  await act(async () => button("Cancel").click());
  expect(dialog()).toBeNull();
  expect(view.board().cards.c1.notes).toBe("");
  await view.unmount();
});

it("shows the date a preset stands for in the date field, and what the card carries under the dialog's title", async () => {
  const view = await mountPayload("dialog-context", {
    columns: [{ id: "todo", title: "To do", cardIds: ["c1", "c2"] }],
    cards: {
      c1: {
        id: "c1",
        title: "Bug",
        notes: "",
        priority: "none",
        due: dueOf("tomorrow"),
        github: { repo: "o/r", number: 7, url: "https://github.com/o/r/issues/7", state: "open" },
        agent: "Batman",
        agentStatus: "blocked",
      },
      c2: { id: "c2", title: "Plain", notes: "", priority: "none" },
    },
  });
  const date = () => dialog()!.querySelector<HTMLInputElement>('input[type="date"]')!;
  const pill = (text: string) => [...dialog()!.querySelectorAll<HTMLElement>('[data-slot="toggle-group-item"]')].find((p) => p.textContent === text)!;
  await view.openCard("c1");
  const description = dialog()!.querySelector('[data-slot="dialog-description"]')!;
  expect(description.textContent).toBe("Issue o/r#7 · Batman is blocked");
  expect(dialog()!.getAttribute("aria-describedby")).toBe(description.id);
  // The preset is the chosen pill; the field beside it shows its day, without being drawn as chosen too.
  expect(pill("Tomorrow").getAttribute("data-state")).toBe("on");
  expect(date().value).toBe(dueOf("tomorrow"));
  expect(date().className).not.toContain("border-dp-accent");
  await act(async () => pill("Next week").click());
  expect(date().value).toBe(dueOf("nextWeek"));
  // A day no preset names: the field is the choice.
  const other = isoDate(new Date(new Date().getFullYear() + 1, 5, 15));
  await act(async () => type(date(), other));
  expect(date().className).toContain("border-dp-accent");
  expect(pill("Next week").getAttribute("data-state")).toBe("off");
  await act(async () => pill("None").click());
  expect(date().value).toBe("");
  await act(async () => button("Cancel").click());

  // A card with neither says nothing there, and the dialog names no description.
  await view.openCard("c2");
  expect(dialog()!.querySelector('[data-slot="dialog-description"]')).toBeNull();
  expect(dialog()!.hasAttribute("aria-describedby")).toBe(false);
  await act(async () => button("Cancel").click());
  await view.unmount();
});

it("creates the card's issue from a row of the dialog, not a fourth button of its footer, saving what was typed first", async () => {
  github.createIssueForCard.mockClear();
  const view = await mountPayload("dialog-issue", {
    columns: [{ id: "todo", title: "To do", cardIds: ["c1", "c2"] }],
    cards: {
      c1: { id: "c1", title: "Bug", notes: "", priority: "none" },
      c2: { id: "c2", title: "Linked", notes: "", priority: "none", github: { repo: "o/r", number: 7, url: "https://github.com/o/r/issues/7", state: "open" } },
    },
    github: { repo: "o/r" },
  });
  await view.openCard("c1");
  const create = button("Create the issue on GitHub");
  const footer = dialog()!.querySelector('[data-slot="dialog-footer"]')!;
  expect(footer.contains(create)).toBe(false);
  expect([...footer.querySelectorAll("button")].map((b) => b.textContent)).toEqual(["Delete", "Cancel", "Save"]);
  // Without a title there is nothing to make an issue of.
  await act(async () => type(titleField(), ""));
  await act(async () => create.click());
  expect(github.createIssueForCard).not.toHaveBeenCalled();
  expect(titleField().getAttribute("aria-invalid")).toBe("true");
  await act(async () => type(titleField(), "Bug in the sync"));
  await act(async () => create.click());
  expect(view.board().cards.c1.title).toBe("Bug in the sync");
  expect(github.createIssueForCard).toHaveBeenCalledWith("dialog-issue", "c1");
  expect(dialog()).toBeNull();

  // A card that has its issue is not offered another.
  await view.openCard("c2");
  expect(button("Create the issue on GitHub")).toBeUndefined();
  await act(async () => button("Cancel").click());
  await view.unmount();
});

it("offers no second Sync from the board's menu while one runs", async () => {
  mockIPC(() => undefined);
  let finish!: (done: boolean) => void;
  github.syncBoard.mockImplementationOnce(() => new Promise<boolean>((resolve) => (finish = resolve)));
  await nodesStore.getState().create("syncing", {
    workspaceId: "w1",
    kind: "kanban",
    payload: { columns: [{ id: "todo", title: "To do", cardIds: [] }], cards: {}, github: { repo: "o/r" } },
  });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<KanbanNode nodeId="syncing" />));
  await act(async () => button("Sync").click());
  await act(async () => press(host.querySelector('button[aria-label="Board menu"]')!, "Enter"));
  const sync = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((i) => i.textContent === "Sync")!;
  expect(sync.getAttribute("aria-disabled")).toBe("true");
  await act(async () => finish(true));
  await act(async () => root.unmount());
  document.body.replaceChildren();
});

/**
 * A board of `columns` whose cards `a` and `b` are both linked to issue #7, each with notes of its own. The ids are
 * the test's own: the board remembers the cards it deleted for the whole run, and other tests delete c1 and c2.
 */
async function twoOfOneIssue(id: string, columns: { id: string; title: string; cardIds: string[] }[], [a, b]: [string, string]) {
  const view = await mountBoard(id, columns);
  const record = nodesStore.getState().nodes[id];
  if (record?.kind !== "kanban") throw new Error("not a kanban");
  const github = { repo: "o/r", number: 7, url: "https://github.com/o/r/issues/7", state: "open" as const };
  const cards = record.payload.cards;
  await act(async () => nodesStore.getState().update(id, { cards: { [a]: { ...cards[a], notes: "A's notes", github }, [b]: { ...cards[b], notes: "B's notes", github } } }));
  const notes = () => {
    const now = nodesStore.getState().nodes[id];
    return now?.kind === "kanban" ? Object.fromEntries(Object.values(now.payload.cards).map((card) => [card.id, card.notes])) : {};
  };
  const deleteCard = async (cardId: string) => {
    await act(async () => press(view.cardButton(cardId), "Enter"));
    await act(async () => button("Delete").click());
  };
  const deleteColumn = async (title: string) => {
    await act(async () => press(view.host.querySelector(`button[aria-label="${title} column menu"]`)!, "Enter"));
    const remove = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((i) => i.textContent === "Delete the column")!;
    await act(async () => remove.click());
  };
  const undos = () => toast.success.mock.calls.map(([, options]) => (options as unknown as { action: { onClick: () => void } }).action.onClick);
  return { ...view, notes, deleteCard, deleteColumn, undos, both: { [a]: "A's notes", [b]: "B's notes" } };
}

it("keeps both cards of one issue when their two deletes are undone, in either order (two Undo toasts at once)", async () => {
  for (const order of [[0, 1], [1, 0]]) {
    toast.success.mockClear();
    const id = `two-undos-${order.join("")}`;
    const [a, b] = [`${id}-a`, `${id}-b`];
    const view = await twoOfOneIssue(id, [{ id: "todo", title: "To do", cardIds: [a, b] }], [a, b]);
    await view.deleteCard(a);
    await view.deleteCard(b);
    const undos = view.undos();
    for (const i of order) await act(async () => undos[i]());
    expect(view.notes()).toEqual(view.both);
    await view.unmount();
  }
});

it("keeps both cards of one issue when a card's delete and its twin's column's are undone, in either order", async () => {
  // The card deleted first, then the column holding its twin; and the column first, then the card.
  for (const columnFirst of [false, true]) {
    for (const order of [[0, 1], [1, 0]]) {
      toast.success.mockClear();
      const id = `card-and-column-${columnFirst ? "column" : "card"}-${order.join("")}`;
      const [a, b] = [`${id}-a`, `${id}-b`];
      const view = await twoOfOneIssue(
        id,
        [
          { id: "todo", title: "To do", cardIds: [a] },
          { id: "doing", title: "Doing", cardIds: [b] },
        ],
        [a, b],
      );
      if (columnFirst) {
        await view.deleteColumn("Doing");
        await view.deleteCard(a);
      } else {
        await view.deleteCard(a);
        await view.deleteColumn("Doing");
      }
      const undos = view.undos();
      for (const i of order) await act(async () => undos[i]());
      expect(view.notes()).toEqual(view.both);
      await view.unmount();
    }
  }
});

it("is hidden while the group it stands in is folded, as the group's terminals and outputs are", async () => {
  mockIPC(() => undefined);
  await nodesStore.getState().create("folded-board", { workspaceId: "w1", kind: "kanban", payload: { columns: [{ id: "todo", title: "To do", cardIds: [] }], cards: {} } });
  const frame = { id: "g", name: "Justice League", x: 0, y: 0, width: 100, height: 100, memberIds: ["batman"], group: { role: "general", pantheon: "dc", folded: true } };
  const scene = [{ id: "folded-board", frameId: "g", isDeleted: false, width: kanbanWidth(1) }];
  const api = { getSceneElements: () => scene, getSceneElementsIncludingDeleted: () => scene, updateScene: () => undefined };
  canvasStore.setState({ api: api as never, frames: [frame] as never });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(<KanbanNode nodeId="folded-board" />));
    expect(host.textContent).not.toContain("To do");
    await act(async () => canvasStore.setState({ frames: [{ ...frame, group: { ...frame.group, folded: false } }] as never }));
    expect(host.textContent).toContain("To do");
  } finally {
    act(() => root.unmount());
    host.remove();
    canvasStore.setState({ api: null, frames: [] });
  }
});

it("copies its dummyplane:// link from the board menu, which an agent reads with read_node", async () => {
  mockIPC(() => undefined);
  const writeText = vi.fn(() => Promise.resolve());
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
  await nodesStore.getState().create("copy-board", { workspaceId: "w1", kind: "kanban", payload: { columns: [{ id: "todo", title: "To do", cardIds: [] }], cards: {} } });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<KanbanNode nodeId="copy-board" />));
  await act(async () => press(host.querySelector('button[aria-label="Board menu"]')!, "Enter"));
  const entry = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((i) => i.textContent === "Copy link")!;
  await act(async () => entry.click());
  expect(writeText).toHaveBeenCalledWith("dummyplane://kanban/copy-board");
  expect(toast.success).toHaveBeenCalledWith("Link copied", { description: "Paste it to an agent" });
  act(() => root.unmount());
  host.remove();
});

it("takes a press on its heads and its ways to add while it is not the active node, and leaves its cards to the canvas", async () => {
  const view = await mountBoard("live-board", [{ id: "todo", title: "To do", cardIds: ["c1"] }]);
  const live = (element: Element) => element.closest("[data-node-chrome]") !== null;
  const controls = [...view.host.querySelectorAll("header button, [data-new-card], section > div:first-child button"), button("Add a column")];
  expect(controls.length).toBeGreaterThanOrEqual(4);
  for (const control of controls) expect(live(control)).toBe(true);
  expect(live(view.cardButton("c1"))).toBe(false);
  expect(live(view.host.querySelector("[data-card-id]")!)).toBe(false);
  await view.unmount();
});
