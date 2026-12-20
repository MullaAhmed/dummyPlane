// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ChatView, type ChatDetails } from "./ChatView";
import type { ChatActions, ChatShown } from "./shown";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const shown: ChatShown = {
  name: "Storm",
  link: { state: "ready" },
  rows: [],
  phase: "idle",
  approvals: [],
  outcomeOf: () => "waiting",
  stepFailed: () => false,
  queued: [],
  errors: [],
  draft: "",
  model: "claude-sonnet-5-5",
};

const actions: ChatActions = {
  setDraft: vi.fn(),
  send: vi.fn(),
  stop: vi.fn(),
  setModel: vi.fn(),
  answer: vi.fn(() => Promise.resolve(true)),
  openStep: vi.fn(() => Promise.resolve(null)),
  sendAgain: vi.fn(),
  discard: vi.fn(),
  retry: vi.fn(),
  queue: {
    edit: vi.fn(() => Promise.resolve(true)),
    remove: vi.fn(() => Promise.resolve(true)),
    move: vi.fn(() => Promise.resolve(true)),
    steer: vi.fn(() => Promise.resolve(true)),
    resume: vi.fn(() => Promise.resolve(true)),
  },
};

let root: Root | undefined;
let host: HTMLDivElement;

async function view(details: ChatDetails = { steps: [] }, onShowOnCanvas: () => void = vi.fn()) {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () =>
    root!.render(<ChatView agent="claude" state={{ dot: "done", label: "Ready" }} folder="C:/Projects/example-project" shown={shown} actions={actions} details={details} onShowOnCanvas={onShowOnCanvas} />),
  );
}

afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  document.body.replaceChildren();
});

describe("the chat view", () => {
  it("names the agent, where it stands and its folder in its head", async () => {
    await view();
    const head = host.querySelector("header")!;
    expect(head.querySelector("h2")!.textContent).toBe("Storm");
    expect(head.textContent).toContain("Ready");
    expect(head.textContent).toContain("C:/Projects/example-project");
  });

  it("calls back on Show on canvas", async () => {
    const onShowOnCanvas = vi.fn();
    await view({ steps: [] }, onShowOnCanvas);
    const show = [...host.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Show on canvas")!;
    await act(async () => show.click());
    expect(onShowOnCanvas).toHaveBeenCalledOnce();
  });

  it("draws the steps, the board card and the last report beside the conversation", async () => {
    await view({
      steps: [
        { title: "Read the code", state: "fait" },
        { title: "Patch the guard", state: "en_cours" },
      ],
      card: { title: "Fix login redirect", column: "In progress", board: "Sprint" },
      report: { word: "Done", summary: "The redirect is fixed." },
    });
    const aside = host.querySelector('aside[aria-label="Details"]')!;
    expect([...aside.querySelectorAll("h3")].map((h) => h.textContent)).toEqual(["Steps", "Board card", "Last report"]);
    expect([...aside.querySelectorAll("li")].map((li) => li.textContent)).toEqual(["Read the codedone", "Patch the guardunder way"]);
    expect(aside.textContent).toContain("Fix login redirect");
    expect(aside.textContent).toContain("Sprint · In progress");
    expect(aside.textContent).toContain("The redirect is fixed.");
  });

  it("has no panel beside the conversation when there is nothing to show in it", async () => {
    await view();
    expect(host.querySelector("aside")).toBeNull();
  });
});
