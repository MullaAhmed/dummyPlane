// @vitest-environment happy-dom
import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { feedOf, type FeedRow } from "@/engine/feed";
import { applyItem, chatPhase, emptyChat, type ChatState } from "@/engine/reducer";
import { ChatBody } from "./ChatBody";
import { plainError } from "./plainError";
import { actionsOf, shownOf } from "./testShape";

vi.mock("./sentImageUrl", () => ({ knownImageUrl: () => undefined, forgetImageUrl: vi.fn(), sentImageUrl: vi.fn(() => Promise.resolve("blob:x")) }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement;
let root: Root;
async function draw(element: ReactElement) {
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  await act(async () => root.render(element));
}
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
});
const press = (words: string) => act(async () => [...host.querySelectorAll("button")].find((one) => one.textContent === words)!.click());

describe("an error of a chat", () => {
  it("the app knows is said in plain words, its own a press away, whole", async () => {
    const raw = "ticket request failed: Failed to fetch";
    await draw(<ChatBody shown={shownOf({ link: { state: "error", message: raw } })} actions={actionsOf()} />);
    expect(host.textContent).toContain("The engine cannot be reached");
    expect(host.textContent).toContain("keeps trying by itself");
    expect(host.textContent).toContain("Try again");
    expect(host.textContent).not.toContain("ticket");
    await press("Details");
    expect(host.querySelector("[data-raw-error]")!.textContent).toBe(raw);
  });

  it("in the conversation too: the agent's program is not on this PC", async () => {
    const raw = "spawn claude ENOENT: the provider did not start";
    await draw(<ChatBody shown={shownOf({ errors: [raw] })} actions={actionsOf()} />);
    expect(host.textContent).toContain("Claude was not found on this PC");
    expect(host.textContent).not.toContain("ENOENT");
    await press("Details");
    expect(host.querySelector("[data-raw-error]")!.textContent).toBe(raw);
  });

  it("of a turn stands where it happened, once, as the engine's thread tells it", async () => {
    const said = "The provider could not start this turn. Retry the turn; if it keeps failing, check the provider setup and server logs.";
    const chat = [
      { kind: "event", sequence: 1, event: { type: "run.updated", payload: { id: "r1", ordinal: 1, status: "failed", startedAt: "2026-12-25T10:00:00Z" } } },
      { kind: "event", sequence: 2, event: { type: "turn-item.updated", payload: { id: "i1", type: "error", runId: "r1", ordinal: 1000003, status: "failed", title: "Provider error", failure: { class: "provider_error", message: said, code: null } } } },
    ].reduce<ChatState>(applyItem, emptyChat);
    await draw(<ChatBody shown={shownOf({ phase: chatPhase(chat), rows: feedOf({ state: chat }) })} actions={actionsOf()} />);
    expect(host.querySelectorAll("[data-chat-failure]")).toHaveLength(1);
    expect(host.textContent).toContain("Claude did not start");
    expect(host.textContent).not.toContain("stopped on an error");
    expect(host.textContent).not.toContain("Provider error");
    await press("Details");
    expect(host.querySelector("[data-raw-error]")!.textContent).toBe(said);
  });

  it("of an agent that is not signed in names the card's Terminal button", async () => {
    for (const raw of ["Not logged in · Please run /login", "Invalid API key · Please run /login", "OAuth token has expired. Please run /login.", "Claude Code is not logged in"]) expect(plainError(raw)?.title).toBe("Claude is not signed in");
    await draw(<ChatBody shown={shownOf({ errors: ["Not logged in · Please run /login"] })} actions={actionsOf()} />);
    expect(host.textContent).toContain("Press Terminal on this card");
  });

  it("that only holds the word login is not taken for a missing sign-in", () => {
    for (const raw of ["GET /api/login returned 500", "npm run /login.sh failed", "error: you are not logged into any GitHub hosts", "The test login-form failed: user not logged in", "Cannot find module ./login"]) expect(plainError(raw)).toBeNull();
  });

  it("the app does not know keeps its own words, in sight", async () => {
    for (const raw of ["The model's server did not answer (529 overloaded)", "spawn npm ENOENT", "Failed to fetch the page example.com"]) expect(plainError(raw)).toBeNull();
    await draw(<ChatBody shown={shownOf({ errors: ["Something nobody met before (code 77)"] })} actions={actionsOf()} />);
    expect(host.textContent).toContain("Something nobody met before (code 77)");
    expect(host.textContent).not.toContain("Details");
  });
});

it("a file a saved conversation only names is a quiet chip, its line a press away", async () => {
  const row: FeedRow = { kind: "message", id: "m", entry: { kind: "message", id: "m", role: "user", text: "Look", origin: "unknown", named: [{ name: "red.png", line: '[Attached image "red.png" is saved at: C:\\x]' }], streaming: false, run: 1, at: 1 } };
  await draw(<ChatBody shown={shownOf({ rows: [row] })} actions={actionsOf()} />);
  const mine = host.querySelector("[data-chat-user]")!;
  expect(mine.textContent).toContain("red.png");
  expect(mine.textContent).not.toContain("saved at");
  await act(async () => mine.querySelector<HTMLButtonElement>("[data-named-file]")!.click());
  expect(mine.textContent).toContain("is saved at: C:\\x");
});
