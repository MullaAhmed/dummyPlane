// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { FeedRow } from "@/engine/feed";
import { emptyChat, type ChatState } from "@/engine/reducer";
import { withVisits } from "@/engine/visits";
import { blocksOf } from "./blocks";
import { ChatFeed } from "./ChatFeed";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => {
  document.body.innerHTML = "";
});

const message = (id: string, role: "user" | "assistant", run: number, text: string): FeedRow => ({ kind: "message", id, entry: { kind: "message", id, role, text, streaming: false, run, at: 0 } });
const state: ChatState = {
  ...emptyChat,
  runs: {
    a: { id: "a", ordinal: 1, status: "completed", begun: true, startedAt: "2026-12-22T14:00:00.000Z" },
    b: { id: "b", ordinal: 2, status: "completed", begun: true, startedAt: "2026-12-22T16:00:00.000Z" },
  },
};
const visit = (text: string, turns = 1) => ({ from: "2026-12-22T15:00:00.000Z", to: "2026-12-22T15:20:00.000Z", turns, text });

async function draw(visits: Parameters<typeof withVisits>[2]) {
  const rows = withVisits([message("q1", "user", 1, "Keep people on our site after sign-in"), message("a1", "assistant", 1, "Done."), message("q2", "user", 2, "Thanks")], state, visits);
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () =>
    root.render(
      <ChatFeed
        blocks={blocksOf(rows, new Map())}
        undrawn={0}
        outcomeOf={() => "waiting"}
        stepFailed={() => false}
        canGoBack={() => false}
        openStep={() => Promise.resolve(null)}
        sendAgain={vi.fn()}
        discard={vi.fn()}
        goBack={() => Promise.resolve(true)}
        openTurn={vi.fn()}
      />,
    ),
  );
  return { host, unmount: () => act(async () => root.unmount()) };
}

describe("a visit to the terminal view, in the conversation", () => {
  it("is a marker line with what was said there folded under it, between the turns around it", async () => {
    const view = await draw([visit("> add a test\nIt is added.", 2)]);
    const details = view.host.querySelectorAll("details");
    expect(details).toHaveLength(1);
    const summary = details[0].querySelector("summary")!;
    expect(summary.textContent).toMatch(/^Went on in terminal view, .+ to .+, 2 turns$/);
    // The person's line and the agent's reply, each a line of its own.
    const said = [...details[0].querySelectorAll("p")].map((p) => p.textContent);
    expect(said).toEqual(["add a test", "It is added."]);
    // Folded to begin with: the transcript opens on a press.
    expect(details[0].open).toBe(false);
    details[0].open = true;
    expect(details[0].open).toBe(true);
    const order = [...view.host.querySelectorAll("[data-chat-user], details")].map((el) => (el.tagName === "DETAILS" ? "visit" : el.textContent));
    expect(order).toEqual(["Keep people on our site after sign-in", "visit", "Thanks"]);
    await view.unmount();
  });

  it("is a bare marker line, with nothing to open, when nothing was said there", async () => {
    const view = await draw([visit("")]);
    expect(view.host.querySelector("details")).toBeNull();
    expect(view.host.textContent).toMatch(/Went on in terminal view, .+ to .+, 1 turn/);
    await view.unmount();
  });

  it("is not there when the chat made no visit", async () => {
    const view = await draw(undefined);
    expect(view.host.textContent).not.toContain("terminal view");
    await view.unmount();
  });
});
