// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { agentMarks } from "@/engine/together/sender";
import type { FeedRow } from "@/engine/feed";
import { ChatBody } from "./ChatBody";
import { actionsOf, shownOf } from "./testShape";

vi.mock("./sentImageUrl", () => ({ knownImageUrl: () => undefined, forgetImageUrl: vi.fn(), sentImageUrl: vi.fn(() => Promise.resolve("blob:picture")) }));

let host: HTMLDivElement;
let root: Root | undefined;
async function body(rows: FeedRow[]) {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(<ChatBody shown={shownOf({ rows })} actions={actionsOf()} />));
  await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
}
afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  document.body.replaceChildren();
});
const said = (id: string, text: string, extra: object = {}): FeedRow => ({ kind: "message", id, entry: { kind: "message", id, role: "user", text, streaming: false, run: 1, at: 1, ...extra } });

describe("what a message went with, and when", () => {
  it("draws a sent picture itself, above the words, and opens it large on a press", async () => {
    await body([said("m1", "This is what I see", { files: [{ id: "a1", type: "image", name: "login.png", mimeType: "image/png", sizeBytes: 10 }] })]);
    const picture = host.querySelector<HTMLImageElement>("[data-chat-image] img")!;
    expect(picture.src).toBe("blob:picture");
    const mine = host.querySelector("[data-chat-user]")!;
    expect(mine.textContent!.indexOf("This is what I see")).toBeGreaterThan(-1);
    expect(mine.firstElementChild!.contains(picture)).toBe(true);
    await act(async () => host.querySelector<HTMLButtonElement>("[data-chat-image]")!.click());
    expect(document.querySelectorAll('img[alt="login.png"]').length).toBe(2);
  });
  it("keeps a file that is no picture as its chip", async () => {
    await body([said("m1", "Notes", { files: [{ id: "a2", type: "file", name: "notes.txt", mimeType: "text/plain", sizeBytes: 10 }] })]);
    expect(host.querySelector("[data-chat-image]")).toBeNull();
    expect(host.textContent).toContain("notes.txt");
  });
  it("writes the time under the person's words, and beside an agent's name", async () => {
    await body([
      said("m1", "hi", { createdAt: "2026-12-23T10:42:00Z" }),
      said("m2", "[dummyPlane] Message from Scout (a linked agent; x): on it", { by: "agent", createdAt: "2026-12-23T10:44:00Z" }),
    ]);
    const time = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
    expect(host.querySelector("[data-chat-user]")!.textContent).toContain(`You · ${time("2026-12-23T10:42:00Z")}`);
    expect(host.querySelector('[data-chat-sender="agent"]')!.textContent).toContain(time("2026-12-23T10:44:00Z"));
  });
});

describe("the marks of one chat's agents", () => {
  it("differ while there are tints enough, each keeping its own when free", () => {
    const names = ["A1", "B2", "C3", "D4", "E5", "F6"];
    const marks = agentMarks(names);
    expect(new Set(Object.values(marks).map((mark) => mark.tint)).size).toBe(6);
    expect(agentMarks(["Scout"]).Scout).toEqual(agentMarks(["Scout", "Tester"]).Scout);
  });
});
