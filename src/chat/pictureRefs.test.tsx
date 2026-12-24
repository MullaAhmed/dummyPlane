// @vitest-environment happy-dom
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Attachment } from "@/engine/attachments";
import type { FeedRow } from "@/engine/feed";
import type { SentFile } from "@/engine/sentMessages";
import { ChatBody } from "./ChatBody";
import type { ChatShown } from "./shown";
import { actionsOf, shownOf } from "./testShape";

vi.mock("./sentImageUrl", () => ({ knownImageUrl: (id: string) => `blob:${id}`, forgetImageUrl: vi.fn(), sentImageUrl: (file: { id: string }) => Promise.resolve(`blob:${file.id}`) }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root | undefined;
/** A chat whose field is live: what is attached and written there stays. */
async function chat(extra: Partial<ChatShown> = {}) {
  const actions = actionsOf();
  function Live() {
    const [draft, setDraft] = useState(extra.draft ?? "");
    const [files, setFiles] = useState<readonly Attachment[]>(extra.files ?? []);
    actions.attach.mockImplementation((added: readonly File[]) => setFiles((there) => [...there, ...added.map((file, i): Attachment => ({ id: `n${there.length + i}`, name: file.name, ...(file.type === "image/png" ? { image: true } : {}), state: { status: "ready", uploadedId: `u${there.length + i}` } }))]));
    return <ChatBody shown={shownOf({ ...extra, draft, files })} actions={{ ...actions, setDraft }} />;
  }
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  await act(async () => root!.render(<Live />));
  return actions;
}
afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  document.body.replaceChildren();
});

const field = () => host.querySelector<HTMLTextAreaElement>("[data-chat-field]")!;
const png = (name: string) => new File(["x"], name, { type: "image/png" });
async function paste(...files: File[]) {
  const event = Object.assign(new Event("paste", { bubbles: true, cancelable: true }), { clipboardData: { files, getData: () => "" } });
  await act(async () => void field().dispatchEvent(event));
}
const sent = (text: string, files: readonly SentFile[]): FeedRow => ({ kind: "message", id: "m1", entry: { kind: "message", id: "m1", role: "user", text, files, streaming: false, run: 1, at: 1 } });
const picture = (id: string): SentFile => ({ id, type: "image", name: `${id}.png`, mimeType: "image/png", sizeBytes: 1 });
const numbers = (within: Element) => [...within.querySelectorAll("[data-chat-image-number]")].map((one) => one.textContent);

describe("a picture in the message field", () => {
  it("is drawn as itself with its number, and its reference stands at the cursor", async () => {
    await chat({ draft: "The button is wrong" });
    field().setSelectionRange(10, 10);
    await paste(png("one.png"));
    expect(field().value).toBe("The button [Image 1] is wrong");
    expect(host.querySelector('[data-chat-file] img')!.getAttribute("src")).toBe("blob:u0");
    expect(numbers(host)).toEqual(["1"]);
    expect([...host.querySelectorAll("[data-chat-refs] mark")].map((mark) => mark.textContent)).toEqual(["[Image 1]"]);
  });

  it("counts after those there; a file that is no picture has no reference and stays a chip", async () => {
    await chat();
    await paste(png("one.png"));
    await paste(new File(["x"], "notes.txt", { type: "text/plain" }), png("two.png"));
    expect(field().value.trim()).toBe("[Image 1] [Image 2]");
    expect(numbers(host)).toEqual(["1", "2"]);
    expect(host.querySelectorAll("[data-chat-file]")).toHaveLength(3);
    expect(host.textContent).toContain("notes.txt");
  });

  it("keeps the picture when its reference is deleted, whole, with one Backspace", async () => {
    await chat();
    await paste(png("one.png"));
    field().setSelectionRange(9, 9);
    await act(async () => void field().dispatchEvent(new KeyboardEvent("keydown", { key: "Backspace", bubbles: true })));
    expect([field().selectionStart, field().selectionEnd]).toEqual([0, 9]);
    expect(numbers(host)).toEqual(["1"]);
  });

  it("opens large on a press, as it does once sent", async () => {
    await chat();
    await paste(png("one.png"));
    await act(async () => host.querySelector<HTMLButtonElement>("[data-chat-image]")!.click());
    expect(document.querySelector('[role="dialog"] img')!.getAttribute("src")).toBe("blob:u0");
  });
});

describe("a reference in what was sent", () => {
  it("is a chip that opens its own picture; one with no picture behind it is plain words", async () => {
    await chat({ rows: [sent("Like [Image 2], not [Image 3]", [picture("a"), picture("b")])] });
    const refs = [...host.querySelectorAll<HTMLButtonElement>("[data-chat-user] [data-chat-ref]")];
    expect(refs.map((ref) => ref.textContent)).toEqual(["[Image 2]"]);
    expect(host.querySelector("[data-chat-user]")!.textContent).toContain("Like [Image 2], not [Image 3]");
    expect(numbers(host.querySelector("[data-chat-user]")!)).toEqual(["1", "2"]);
    await act(async () => refs[0]!.click());
    expect(document.querySelector('[role="dialog"] img')!.getAttribute("src")).toBe("blob:b");
  });

  it("is a chip on a queued message too, and a picture its words do not name is named after them", async () => {
    await chat({ phase: "running", queued: [{ runId: "r", messageId: "q", text: "Then [Image 1]", files: [picture("a"), picture("b")], held: false }] });
    expect([...host.querySelectorAll("[data-chat-queue] [data-chat-ref]")].map((ref) => ref.textContent)).toEqual(["[Image 1]", "[Image 2]"]);
  });
});
