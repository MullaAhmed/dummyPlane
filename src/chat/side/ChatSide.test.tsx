// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { mockIPC } from "@tauri-apps/api/mocks";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createWire } from "@/agents/wires";
import { createNodeElement } from "@/canvas/nodeElement";
import { editStoredScene, forgetScene, rememberScene } from "@/canvas/sceneCache";
import type { KanbanPayload, TerminalPayload } from "@/nodes/types";
import { AGENT_NOTE, withNoteLink } from "@/nodes/note/link";
import { agentActivityStore } from "@/store/agentActivity";
import { nodesStore } from "@/store/nodes";
import { terminalStatusStore } from "@/store/terminalStatus";
import { chatViewStore } from "../chatViewStore";
import { workspacesStore, type Workspace } from "@/store/workspaces";
import { goToAgent } from "@/commands/goToRun";
import { FLOAT_INSET } from "@/shell/layout";
import { ChatSide } from "./ChatSide";
import { SideBar } from "./SideBar";
import { SIDE_SPLIT, sideStore, useSide } from "./sideStore";

vi.mock("@/commands/goToRun", () => ({ goToAgent: vi.fn() }));
vi.mock("@excalidraw/excalidraw", () => ({ CaptureUpdateAction: { IMMEDIATELY: "immediately", NEVER: "never" }, newElementWith: (e: object, f: object) => ({ ...e, ...f }) }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const LINK = { of: "quill", x: "right" as const, dx: 16, y: "top" as const, dy: 0 };
const at = (kind: "terminal" | "note" | "kanban", id: string, x: number): ExcalidrawElement => ({ ...createNodeElement(kind, { x, y: 0 }), id });
const note = (id: string, mark = {}): ExcalidrawElement => {
  const element = at("note", id, 900);
  return { ...element, customData: { ...withNoteLink(element.customData, LINK), ...mark } };
};
const board = (title: string): KanbanPayload =>
  ({ title, columns: [{ id: "todo", title: "To do", cardIds: ["c1"] }, { id: "doing", title: "In progress", cardIds: ["c2"] }], cards: { c1: { id: "c1", title: "Write the docs", notes: "", priority: "none" }, c2: { id: "c2", title: "Patch the guard", notes: "", priority: "none" } } }) as KanbanPayload;

let root: Root;
let room = 1200;

function View({ nodeId }: { nodeId: string | null }) {
  const side = useSide(room, 500);
  return (
    <>
      <SideBar nodeId={nodeId} side={side} />
      <ChatSide nodeId={nodeId} side={side} />
    </>
  );
}
const draw = (nodeId: string | null = "quill") => act(async () => root.render(<View nodeId={nodeId} />));
const button = (tab: string) => document.querySelector<HTMLElement>(`[data-side-button="${tab}"]`);
const press = (tab: string) => act(async () => button(tab)!.click());
const pane = () => document.querySelector<HTMLElement>("[data-chat-side]");
const add = (id: string, kind: "terminal" | "note" | "kanban", payload: object) => nodesStore.getState().create(id, { workspaceId: "w1", kind, payload } as never);

beforeEach(async () => {
  mockIPC(() => undefined);
  localStorage.clear();
  room = 1200;
  sideStore.setState({ open: false, tab: "notes" });
  nodesStore.setState({ nodes: {} });
  agentActivityStore.setState({ activities: {} });
  terminalStatusStore.setState({ statuses: {} });
  workspacesStore.setState({ activeId: "w2", workspaces: [{ id: "w1", kind: "canvas", name: "One" } as unknown as Workspace] });
  await add("quill", "terminal", { title: "", name: "Quill", agent: "claude", cwd: "C:/api", shell: "default", command: "", engine: { threadId: "t", model: "m" } } as TerminalPayload);
  await add("mine", "note", { text: "Ask about the login" });
  await add("its", "note", { text: "Fix login redirect\nRead the auth code" });
  await add("b1", "kanban", board("Sprint"));
  await add("b2", "kanban", board("Later"));
  const [quill, b1] = [at("terminal", "quill", 0), at("kanban", "b1", 2000)];
  rememberScene("w1", [quill, b1, at("kanban", "b2", 4000), note("mine"), note("its", { [AGENT_NOTE]: true }), createWire(quill, b1) as ExcalidrawElement], {} as never, {}, []);
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  forgetScene("w1");
  document.body.replaceChildren();
});

const texts = () => [...document.querySelectorAll<HTMLTextAreaElement>("[data-chat-note] textarea")].map((field) => field.value);

it("shows the notes that stand beside the chat's card, the agent's first, and follows quick_note", async () => {
  await draw();
  expect(button("notes")!.textContent).toBe("Notes2");
  await press("notes");
  expect(texts()).toEqual(["Fix login redirect\nRead the auth code", "Ask about the login"]);
  // quick_note writes the note's own record: nothing is copied here.
  await act(async () => nodesStore.getState().update("its", { text: "Login fixed" }));
  expect(texts()[0]).toBe("Login fixed");
});

it("follows a note that comes to, or leaves, a canvas that is not on screen", async () => {
  await draw();
  await press("notes");
  await add("late", "note", { text: "Late" });
  const { cachedElements } = await import("@/canvas/sceneCache");
  await act(async () => editStoredScene("w1", [...cachedElements("w1")!, note("late")]));
  expect(texts()).toContain("Late");
  await act(async () => editStoredScene("w1", cachedElements("w1")!.map((e) => (e.id === "late" ? { ...e, isDeleted: true } : e))));
  expect(texts()).not.toContain("Late");
});

it("gives the keyboard to the note just added, and leaves it alone after", async () => {
  await draw();
  await press("notes");
  await act(async () => document.querySelector<HTMLButtonElement>("[data-add-note]")!.click());
  await vi.waitFor(() => expect(texts()).toHaveLength(3));
  const fields = [...document.querySelectorAll<HTMLTextAreaElement>("[data-chat-note] textarea")];
  const fresh = fields.find((field) => field.value === "")!;
  await vi.waitFor(() => expect(document.activeElement).toBe(fresh));
  const other = fields.find((field) => field !== fresh)!;
  other.focus();
  await act(async () => nodesStore.getState().update("its", { text: "Changed" }));
  expect(document.activeElement).toBe(other);
});

it("writes a note in its own record, as the canvas does", async () => {
  await draw();
  await press("notes");
  const field = document.querySelector<HTMLTextAreaElement>('[data-chat-note="mine"] textarea')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, "Asked");
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(nodesStore.getState().nodes.mine.payload).toMatchObject({ text: "Asked" });
});

it("says where the work stands in a line, a failed step plainly, and nothing with no steps", async () => {
  await draw();
  expect(button("steps")).toBeNull();
  await act(async () => nodesStore.getState().update("quill", { steps: [{ title: "Read", state: "fait" }, { title: "Test", state: "echec" }, { title: "Patch", state: "en_cours" }, { title: "Report", state: "a_venir" }] }));
  expect(button("steps")!.textContent).toBe("Step 3 of 4Patch1 failed");
  await press("steps");
  expect([...pane()!.querySelectorAll("[data-step-state]")].map((li) => li.getAttribute("data-step-state"))).toEqual(["fait", "echec", "en_cours", "a_venir"]);
  await act(async () => nodesStore.getState().update("quill", { steps: [{ title: "Read", state: "fait" }] }));
  expect(button("steps")!.textContent).toBe("1 of 1 done");
});

it("draws the wired board alone, its agent's card marked, and changes the canvas's own record", async () => {
  await act(async () => nodesStore.getState().update("quill", { forCards: [{ board: "b1", card: "c2" }] }));
  await draw();
  await press("board");
  expect(pane()!.querySelector("[data-kanban]")!.getAttribute("data-kanban")).toBe("b1");
  expect([...pane()!.querySelectorAll("[data-own-card]")].map((card) => card.getAttribute("data-card-id"))).toEqual(["c2"]);
  const card = pane()!.querySelector('[data-card-id="c1"] [data-card-open]')!;
  await act(async () => card.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", altKey: true, bubbles: true, cancelable: true })));
  expect((nodesStore.getState().nodes.b1.payload as KanbanPayload).columns.map((column) => column.cardIds)).toEqual([[], ["c2", "c1"]]);
});

const box = (id: string) => pane()!.querySelector<HTMLElement>(`[data-column-id="${id}"]`)!;
const boardNow = () => nodesStore.getState().nodes.b1.payload as KanbanPayload;
const withDone = () => {
  const { columns, cards } = board("Sprint");
  return { title: "Sprint", columns: [...columns, { id: "done", title: "Done", cardIds: ["c3"] }], cards: { ...cards, c3: { id: "c3", title: "Read the code", notes: "", priority: "none" } } } as KanbanPayload;
};

it("reads top to bottom in a narrow pane, each column foldable, the finished one folded at first", async () => {
  await act(async () => nodesStore.getState().update("b1", withDone()));
  await draw();
  await press("board");
  expect(pane()!.querySelector("[data-stacked]")).not.toBeNull();
  const shut = () => ["todo", "doing", "done"].map((id) => box(id).querySelector("[data-column-fold]")!.getAttribute("aria-expanded"));
  expect(shut()).toEqual(["true", "true", "false"]);
  expect(box("done").querySelector("[data-card-id]")).toBeNull();
  await act(async () => box("done").querySelector<HTMLElement>("[data-column-fold]")!.click());
  await act(async () => box("todo").querySelector<HTMLElement>("[data-column-fold]")!.click());
  expect(shut()).toEqual(["false", "true", "true"]);
  // Another tab and back: as it was left.
  await press("notes");
  await press("board");
  expect(shut()).toEqual(["false", "true", "true"]);
});

it("shows the finished column when the chat's own card is in it", async () => {
  await add("b3", "kanban", withDone());
  const { cachedElements } = await import("@/canvas/sceneCache");
  const elements = cachedElements("w1")!;
  const b3 = at("kanban", "b3", 6000);
  await act(async () => editStoredScene("w1", [...elements, b3, createWire(elements.find((e) => e.id === "quill")!, b3) as ExcalidrawElement]));
  await act(async () => nodesStore.getState().update("quill", { forCards: [{ board: "b3", card: "c3" }] }));
  await draw();
  await press("board");
  expect(box("done").querySelector('[data-own-card][data-card-id="c3"]')).not.toBeNull();
});

it("moves a card from its menu in two presses, into a folded column too", async () => {
  await act(async () => nodesStore.getState().update("b1", withDone()));
  await draw();
  await press("board");
  if (box("done").querySelector("[data-card-id]")) await act(async () => box("done").querySelector<HTMLElement>("[data-column-fold]")!.click());
  const menu = pane()!.querySelector<HTMLElement>('[data-card-id="c2"] [aria-label="Card actions"]')!;
  await act(async () => menu.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })));
  await act(async () => document.querySelector<HTMLElement>('[data-move-to="done"]')!.click());
  expect(boardNow().columns.map((column) => column.cardIds)).toEqual([["c1"], [], ["c3", "c2"]]);
});

it("widens for the board where there is room, and gives its width back", async () => {
  room = 1800;
  await draw();
  await press("notes");
  const widen = () => pane()!.querySelector<HTMLElement>("[data-side-widen]");
  expect(widen()).toBeNull();
  await press("board");
  await act(async () => widen()!.click());
  expect(pane()!.style.width).toBe("820px");
  await act(async () => widen()!.click());
  expect(pane()!.style.width).toBe("336px");
  // Widened, a smaller window narrows it; it does not take the board away.
  await act(async () => widen()!.click());
  room = 900;
  await draw();
  expect(pane()!.style.width).toBe(`${900 - 500 - FLOAT_INSET}px`);
});

it("names the board once: by its title when it is alone, by its picker when there are several", async () => {
  await draw();
  await press("board");
  const head = () => pane()!.querySelector("[data-kanban] header")!;
  expect(head().textContent).toContain("Sprint");
  expect(head().querySelector('[aria-label="Board shown"]')).toBeNull();
  const { cachedElements } = await import("@/canvas/sceneCache");
  const elements = cachedElements("w1")!;
  const wire = createWire(elements.find((e) => e.id === "quill")!, elements.find((e) => e.id === "b2")!) as ExcalidrawElement;
  await act(async () => editStoredScene("w1", [...elements, wire]));
  expect(head().querySelector('[aria-label="Board shown"]')!.textContent).toBe("Sprint");
  expect(pane()!.textContent!.split("Sprint")).toHaveLength(2);
});

it("gives way in a narrow window, shows when asked for all the same, and stays closed once closed", async () => {
  sideStore.setState({ open: true, tab: "notes" });
  room = 700;
  await draw();
  expect(pane()).toBeNull();
  await press("notes");
  expect(pane()).not.toBeNull();
  await press("notes");
  expect([pane(), sideStore.getState().open]).toEqual([null, false]);
  expect(JSON.parse(localStorage.getItem("dp.chat.side")!)).toEqual({ open: false, tab: "notes" });
});

it("says over the chat page who the agent is, where it stands and what it reported", async () => {
  await act(async () => nodesStore.getState().update("quill", { lastReport: { status: "blocked", summary: "Needs a login" } }));
  const bar = () => document.querySelector("[data-side-agent]");
  await draw();
  expect(bar()).toBeNull();
  await act(async () => root.render(<SideBar nodeId="quill" side={{ tab: null, most: 600, toggle: () => undefined, show: () => undefined, close: () => undefined }} agent />));
  expect(bar()!.textContent).toContain("Quill");
  expect(bar()!.textContent).toContain("Ready· reported: blocked");
  expect(bar()!.querySelector('[aria-label="Show on canvas"]')).not.toBeNull();
});

const waits = (id: string, since: number, message?: string) =>
  act(async () => {
    terminalStatusStore.setState((s) => ({ statuses: { ...s.statuses, [id]: { state: "running" } } }) as never);
    agentActivityStore.getState().apply({ nodeId: id, activity: "waiting", since, message });
  });
const waiting = () => document.querySelector<HTMLElement>("[data-side-waiting]");
const agentCard = (id: string, name: string, chat: boolean) =>
  add(id, "terminal", { title: "", name, agent: "claude", cwd: "C:/api", shell: "default", command: "", ...(chat ? { engine: { threadId: id, model: "m" } } : {}) });

it("says that another agent waits, never the one on screen, and goes round all of them, a press each", async () => {
  await agentCard("robin", "Robin", true);
  await agentCard("cyborg", "Cyborg", true);
  await draw();
  await waits("quill", 1);
  expect(waiting()).toBeNull();
  await waits("robin", 2, "Which codes?");
  await waits("cyborg", 3);
  expect(waiting()!.textContent).toBe("Robin is waiting for you+ 1 more");
  await act(async () => waiting()!.click());
  expect(chatViewStore.getState()).toMatchObject({ open: true, nodeId: "robin" });
  await draw("robin");
  expect(waiting()!.textContent).toBe("Cyborg is waiting for you+ 1 more");
  await draw("cyborg");
  expect(waiting()!.textContent).toBe("Quill is waiting for you+ 1 more");
});

it("goes to the card of an agent that waits in a terminal, out of the view", async () => {
  await agentCard("robin", "Robin", false);
  await draw();
  await waits("robin", 1);
  chatViewStore.setState({ open: true });
  await act(async () => waiting()!.click());
  expect(chatViewStore.getState().open).toBe(false);
  expect(goToAgent).toHaveBeenCalledWith(expect.objectContaining({ id: "robin", workspaceId: "w1" }));
});

it("says who waits on a page of no chat too, with nothing else on the bar", async () => {
  await draw(null);
  await waits("quill", 1);
  expect(document.querySelector("[data-chat-side-bar]")!.textContent).toBe("Quill is waiting for you");
});

it("has nothing around a page of no chat", async () => {
  sideStore.setState({ open: true, tab: "notes" });
  await draw(null);
  expect(document.querySelector("[data-chat-side-bar], [data-chat-side]")).toBeNull();
});

const field = () => pane()!.querySelector<HTMLInputElement>('[data-chat-edit] input[aria-label="Name"]')!;

it("opens the canvas's own Edit panel for the chat, beside it, and closes it on a second press", async () => {
  await draw();
  expect(button("edit")!.textContent).toBe("Edit");
  await press("edit");
  expect(button("edit")!.getAttribute("aria-expanded")).toBe("true");
  expect(field().value).toBe("Quill");
  // The pane has its own X; a copy would go on the canvas in front, under the view.
  expect(pane()!.querySelectorAll('[aria-label="Close the panel"]')).toHaveLength(1);
  expect(pane()!.querySelector('[aria-label="Duplicate"]')).toBeNull();
  await press("edit");
  expect(pane()).toBeNull();
});

it("follows the chat on screen, and never saves a name typed for one on the next, of the same name too", async () => {
  await agentCard("twin", "Quill", true);
  await draw();
  await press("edit");
  const typed = field();
  typed.value = "Half typed";
  await draw("twin");
  expect(pane()!.querySelector("[data-chat-edit]")!.getAttribute("data-chat-edit")).toBe("twin");
  expect(field()).not.toBe(typed);
  expect(field().value).toBe("Quill");
  expect(nodesStore.getState().nodes.twin.payload).toMatchObject({ name: "Quill" });
});

it("edits a chat in terminal view and an agent in a terminal as terminals, a chat as the engine's", async () => {
  await agentCard("term", "Robin", false);
  await add("aside", "terminal", { title: "", name: "Cyborg", agent: "claude", cwd: "C:/api", shell: "default", command: "", chatAside: { threadId: "a", model: "m" } });
  const shell = () => pane()!.querySelector('[role="combobox"][aria-label="Shell"]');
  await draw();
  await press("edit");
  expect(shell()).toBeNull();
  for (const id of ["term", "aside"]) {
    await draw(id);
    expect(shell(), id).not.toBeNull();
  }
});

it("is no empty panel on a page of no chat: neither control nor pane", async () => {
  sideStore.setState({ open: true, tab: "edit" });
  await draw(null);
  expect([button("edit"), pane()]).toEqual([null, null]);
});

it("keeps the width it has on the canvas, and opens at a press where only a narrower tab would fit", async () => {
  const { setSplit } = await import("@/lib/split");
  setSplit(SIDE_SPLIT, 288);
  try {
    // Room for the notes at 288 px, not for the Edit panel at 336.
    room = 500 + FLOAT_INSET + 300;
    await draw();
    await press("notes");
    expect(pane()!.style.width).toBe("288px");
    await press("edit");
    expect(pane()!.style.width).toBe("336px");
  } finally {
    setSplit(SIDE_SPLIT, null);
  }
});
