// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { toast } from "sonner";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { chatOf, chatStore, useChat, useChatDraft, useChatFiles } from "@/engine/chatStore";
import { editOf } from "@/engine/chatFiles";
import { cancelEdit } from "@/engine/queuedEdits";
import { emptyChat, queuedMessages, type ChatState } from "@/engine/reducer";
import { ChatBody } from "./ChatBody";
import { actionsOf, shownOf } from "./testShape";

vi.mock("@excalidraw/excalidraw", () => ({}));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const actions = actionsOf();
const message = (run: number, text: string, more: object = {}) => ({ kind: "message" as const, id: `m${run}`, role: "user" as const, text, streaming: false, run, at: run, ...more });
const picture = (id: string) => ({ id, type: "image" as const, name: `${id}.png`, mimeType: "image/png", sizeBytes: 1 });
const waiting = (more: object = {}): ChatState => ({
  ...emptyChat,
  launched: true,
  runs: { r1: { id: "r1", ordinal: 1, status: "queued", begun: false }, r2: { id: "r2", ordinal: 2, status: "queued", begun: false } },
  unbegun: [message(1, "And the tests", more), message(2, "Then the docs")] as ChatState["unbegun"],
});

let root: Root;
let host: HTMLDivElement;
function Chat() {
  const draft = useChatDraft("quill");
  const files = useChatFiles("quill");
  return <ChatBody shown={shownOf({ draft, files, queued: queuedMessages(useChat("quill")), phase: "running" })} actions={{ ...actions, setDraft: (text) => chatStore.getState().setDraft("quill", text) }} />;
}
const show = (element = <Chat />) => act(async () => root.render(element));
const setChat = (chat: ChatState) => act(async () => chatStore.getState().update("quill", () => chat));
/** The agent takes the first waiting message up. */
const takenUp = () => setChat({ ...chatOf("quill"), runs: { ...chatOf("quill").runs, r1: { ...chatOf("quill").runs.r1, status: "running", begun: true } } });
const pencil = (row = 0) => act(async () => host.querySelectorAll<HTMLButtonElement>('[aria-label="Edit"]')[row].click());
const editor = () => host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Change the waiting message"]');
const field = () => host.querySelector<HTMLTextAreaElement>("[data-chat-field]")!;
const type = (text: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(editor(), text);
    editor()!.dispatchEvent(new Event("input", { bubbles: true }));
  });
const press = (key: string) => act(async () => void editor()!.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })));

beforeEach(async () => {
  vi.clearAllMocks();
  vi.spyOn(toast, "info").mockReturnValue("");
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  chatStore.getState().update("quill", () => waiting());
  await show();
});
afterEach(async () => {
  await act(async () => root.unmount());
  ["r1", "r2"].forEach(cancelEdit);
  for (const id of ["quill", editOf("r1"), editOf("r2")]) chatStore.getState().drop(id);
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

it("puts the words typed into a waiting message in the field when the agent takes it up, says so, and gives the field the keyboard", async () => {
  await pencil();
  await type("And all the tests");
  await act(async () => editor()!.focus());
  await takenUp();
  expect(editor()).toBeNull();
  expect(field().value).toBe("And all the tests");
  expect(document.activeElement).toBe(field());
  expect(field().selectionStart).toBe("And all the tests".length);
  expect(toast.info).toHaveBeenCalledOnce();
});

it("opens a change with the cursor after its words", async () => {
  await pencil();
  expect([editor()!.selectionStart, editor()!.selectionEnd]).toEqual(["And the tests".length, "And the tests".length]);
});

it("puts them after what is written there", async () => {
  await act(async () => chatStore.getState().setDraft("quill", "Half a thought"));
  await pencil();
  await type("And all the tests");
  await takenUp();
  expect(field().value).toBe("Half a thought\n\nAnd all the tests");
});

it("leaves the field alone, and says nothing, when nothing was changed", async () => {
  await pencil();
  await takenUp();
  expect(field().value).toBe("");
  expect(toast.info).not.toHaveBeenCalled();
});

it("keeps a change while the card is off screen, there again or in the field", async () => {
  await pencil();
  await type("And all the tests");
  await show(<p />);
  await show();
  expect(editor()!.value).toBe("And all the tests");
  await show(<p />);
  await takenUp();
  await show();
  expect(field().value).toBe("And all the tests");
});

it("changes two at once, neither lost to the other", async () => {
  await pencil(0);
  await type("And all the tests");
  await pencil(0);
  expect([...host.querySelectorAll<HTMLTextAreaElement>("[data-chat-queue] textarea")].map((each) => each.value)).toEqual(["And all the tests", "Then the docs"]);
});

it("counts the message's own pictures out: they went with it", async () => {
  await setChat(waiting({ text: "See [Image 1]", files: [picture("own")] }));
  await pencil();
  await type("See [Image 1] and the menu");
  await takenUp();
  expect(field().value).toBe("See and the menu");
  expect(chatStore.getState().files.quill).toBeUndefined();
});

it("keeps what is typed while a save is under way, and puts it in the field when the save comes too late", async () => {
  let answer: (taken: boolean) => void = () => undefined;
  vi.mocked(actions.queue.edit).mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
  await pencil();
  await type("And all the tests");
  await press("Enter");
  await takenUp();
  expect(field().value).toBe("");
  await act(async () => answer(false));
  expect(field().value).toBe("And all the tests");
});
