// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ListChat } from "@/engine/manage/chat";
import { menuFor } from "@/engine/manage/menu";
import { ChatList } from "./ChatList";
import { chatSections } from "./listView";
import type { ChatListActions, ChatListShown } from "./shown";
import { asking, chat, minutesAgo, NOW } from "./testChats";
import { hintOf } from "@/shell/hintOf.testing";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let host: HTMLElement;
let actions: ChatListActions;

beforeEach(() => {
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  actions = { open: vi.fn(), change: vi.fn(), newChat: vi.fn(), newWorktreeChat: vi.fn(), setQuery: vi.fn(), showOlder: vi.fn(), showArchive: vi.fn() };
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
});

const CHATS = [chat("a", { createdAt: minutesAgo(100) }), chat("b", { createdAt: minutesAgo(200) }), chat("c", { createdAt: minutesAgo(300) }), chat("busy", { ...asking(), title: "Pay" })];

async function draw(extra: Partial<ChatListShown> = {}, chats: readonly ListChat[] = CHATS) {
  const of = (id: string) => chats.find((one) => one.id === id);
  const shown: ChatListShown = {
    list: chatSections(chats, { now: NOW }),
    now: NOW,
    openId: null,
    read: true,
    query: "",
    found: null,
    archive: null,
    tags: [],
    groups: [],
    chatOf: of,
    menuOf: (ids) => menuFor(ids.flatMap((id) => of(id) ?? []), { now: NOW, groupsOn: true }),
    cardsOf: (ids) => ids.length,
    ...extra,
  };
  await act(async () => root.render(<ChatList shown={shown} actions={actions} />));
}

const row = (id: string) => host.querySelector<HTMLElement>(`[data-chat-row="${id}"]`)!;
const opener = (id: string) => row(id).querySelector<HTMLElement>("[data-chat-open]")!;
const click = (target: Element, init: MouseEventInit = {}) => act(async () => void target.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, ...init })));
const bar = () => host.querySelector<HTMLElement>("[data-picked-bar]");
const press = (text: string, within: ParentNode = document) => click([...within.querySelectorAll("button, [role=menuitem]")].find((each) => each.textContent?.trim() === text)!);
/** The pointer comes over a row, and leaves it: a row's buttons are there only while it is pointed at or holds the keyboard. */
const point = (id: string) => act(async () => void row(id).dispatchEvent(new PointerEvent("pointerover", { bubbles: true, relatedTarget: document.body })));
const leave = (id: string) => act(async () => void row(id).dispatchEvent(new PointerEvent("pointerout", { bubbles: true, relatedTarget: document.body })));
const names = (id: string) => [...row(id).querySelectorAll("[data-row-actions] button")].map((each) => each.getAttribute("aria-label"));
const key = (target: Element, name: string) => act(async () => void target.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true })));

describe("the chat list", () => {
  it("opens a chat on a click, and says what one asks without offering to allow it there", async () => {
    await draw();
    await click(opener("a"));
    expect(actions.open).toHaveBeenCalledExactlyOnceWith("a");
    expect(row("busy").textContent).toContain("Wants to run a command");
    expect(host.textContent).not.toMatch(/Allow|Deny/);
  });

  it("goes from chat to chat with the arrows, over the sections", async () => {
    await draw();
    opener("busy").focus();
    await key(opener("busy"), "ArrowDown");
    expect(document.activeElement).toBe(opener("a"));
    await key(opener("a"), "ArrowUp");
    expect(document.activeElement).toBe(opener("busy"));
  });

  it("picks with Ctrl and Shift, changes the picked ones together, and then lets them go", async () => {
    await draw();
    await click(opener("a"), { ctrlKey: true });
    await click(opener("c"), { shiftKey: true });
    expect(actions.open).not.toHaveBeenCalled();
    expect(bar()!.textContent).toContain("3 picked");
    await press("Settle", bar()!);
    expect(actions.change).toHaveBeenCalledExactlyOnceWith(["a", "b", "c"], { type: "settle" });
    expect(bar()).toBeNull();
  });

  it("lets go of a picked chat that left the list, so nothing unseen is changed", async () => {
    await draw();
    await click(opener("a"), { ctrlKey: true });
    await click(opener("b"), { ctrlKey: true });
    await draw({}, CHATS.filter(({ id }) => id !== "b"));
    await press("Pin", bar()!);
    expect(actions.change).toHaveBeenCalledExactlyOnceWith(["a"], { type: "pin" });
  });

  it("lets the picked ones go on Escape", async () => {
    await draw();
    await click(opener("a"), { ctrlKey: true });
    await key(opener("a"), "Escape");
    expect(bar()).toBeNull();
  });

  it("offers no change the engine would refuse: a chat that asks is not settled from its row", async () => {
    await draw();
    for (const id of ["a", "busy"]) await point(id);
    expect(names("a")).toEqual(["Snooze a", "Settle", "Menu of a"]);
    expect(names("busy")).toEqual(["Menu of Pay"]);
  });

  it("has a row's buttons for the pointer and for the keyboard alike, and puts them away after both", async () => {
    await draw();
    expect(names("a")).toEqual([]);
    await act(async () => opener("a").focus());
    expect(names("a")).toEqual(["Snooze a", "Settle", "Menu of a"]);
    // Pointed at as well, it keeps them when the keyboard goes on.
    await point("a");
    await act(async () => opener("b").focus());
    expect(names("a")).toHaveLength(3);
    await leave("a");
    expect(names("a")).toEqual([]);
    expect(names("b")).toHaveLength(3);
  });

  it("keeps the buttons while their menu is open, wherever the pointer goes, and gives them the keyboard back", async () => {
    await draw();
    await point("a");
    await act(async () => void row("a").dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })));
    await leave("a");
    expect(document.querySelector('[role="menu"]')).not.toBeNull();
    expect(names("a")).toHaveLength(3);
    await act(async () => void document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
    expect(document.querySelector('[role="menu"]')).toBeNull();
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Menu of a");
  });

  it("asks before it deletes, and says the card goes too", async () => {
    await draw();
    await act(async () => void row("a").dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })));
    await press("Delete chat");
    const dialog = document.querySelector('[role="dialog"]')!;
    expect(dialog.textContent).toContain("Its card on the canvas closes too. This cannot be undone");
    expect(actions.change).not.toHaveBeenCalled();
    await press("Delete", dialog);
    expect(actions.change).toHaveBeenCalledExactlyOnceWith(["a"], { type: "delete" });
  });

  it("says nothing before the engine's first list, then that there is none", async () => {
    await draw({ read: false }, []);
    expect(host.textContent).not.toContain("No chats yet");
    await draw({}, []);
    expect(host.textContent).toContain("No chats yet");
  });

  it("shows the archive in the list's place", async () => {
    const archived = chat("old", { archivedAt: minutesAgo(5) });
    await draw({ archive: { rows: [{ chat: archived, status: "ready", unread: false, at: archived.archivedAt }], state: "read" }, menuOf: () => menuFor([archived], { now: NOW, groupsOn: true }) });
    expect([...host.querySelectorAll("[data-chat-row]")].map((each) => each.getAttribute("data-chat-row"))).toEqual(["old"]);
    await press("All chats");
    expect(actions.showArchive).toHaveBeenCalledExactlyOnceWith(false);
  });
});

describe("a chat's pull request on its row", () => {
  it("says the number and the state, in a word where the row has a line for it", async () => {
    await draw({ pulls: { busy: { number: 42, state: "open", others: 2 }, a: { number: 7, state: "merged", others: 0 } } });
    const mark = (id: string) => row(id).querySelector("[data-row-pull]");
    expect(mark("busy")?.textContent).toBe("Pull request#42Open+2");
    expect(await hintOf(mark("busy")!)).toBe("Pull request #42, open");
    expect(mark("a")?.textContent).toBe("Pull request#7Merged");
    expect(mark("b")).toBeNull();
  });

  it("folds what is finished away behind its heading, counted, and says what an agent is on beside its state", async () => {
    localStorage.removeItem("dp.chat.list.open");
    const chats = [chat("a", { title: "Quill" }), chat("done", { title: "Storm", settled: true, settledAt: minutesAgo(5) })];
    const of = (id: string) => chats.find((one) => one.id === id);
    const list = chatSections(chats, { now: NOW }, { a: { nodeId: "n-a", name: "Quill", doing: "Fix the guard" } });
    await act(async () =>
      root.render(
        <ChatList
          shown={{ list, now: NOW, openId: null, read: true, query: "", found: null, archive: null, tags: [], groups: [], chatOf: of, menuOf: (ids) => menuFor(ids.flatMap((id) => of(id) ?? []), { now: NOW, groupsOn: true }), cardsOf: () => 0 }}
          actions={actions}
        />,
      ),
    );
    // A name and a dot alone say nothing of the work: the row names it.
    expect(host.querySelector('[data-chat-row="a"] [data-chat-doing]')!.textContent).toContain("Fix the guard");
    // The settled one is counted on its heading, and drawn only once the heading is pressed.
    const heading = host.querySelector<HTMLButtonElement>('[data-list-part="settled"] button[aria-expanded]')!;
    expect(heading.getAttribute("aria-expanded")).toBe("false");
    expect(heading.textContent).toContain("1");
    expect(host.querySelector('[data-chat-row="done"]')).toBeNull();
    await act(async () => heading.click());
    expect(heading.getAttribute("aria-expanded")).toBe("true");
    expect(host.querySelector('[data-chat-row="done"]')).not.toBeNull();
    // Kept over a start.
    expect(JSON.parse(localStorage.getItem("dp.chat.list.open")!)).toEqual(["settled"]);
    localStorage.removeItem("dp.chat.list.open");
  });
});
