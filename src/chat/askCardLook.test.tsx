// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Question } from "@/engine/requests";
import { ChatBody } from "./ChatBody";
import type { ChatShown } from "./shown";
import { actionsOf, shownOf } from "./testShape";

vi.mock("@excalidraw/excalidraw", () => ({}));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | undefined;
let host: HTMLDivElement;

async function body(extra: Partial<ChatShown>) {
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  await act(async () => root!.render(<ChatBody shown={shownOf(extra)} actions={{ ...actionsOf(), say: vi.fn(() => Promise.resolve(true)), putAside: vi.fn() }} />));
}
afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  document.body.replaceChildren();
});

const approval = { id: "a1", kind: "command", text: "pnpm test", cut: false, hidden: [] };
const options = ["One", "Two", "Three", "Four", "Five", "Six"].map((label) => ({ label, value: label }));
const question: Question = { requestId: "q1", threadId: "t1", viaMessage: false, questions: [{ id: "where", header: "After sign-in", question: "Where to?", options }] };
const STATES: [string, Partial<ChatShown>, string][] = [
  ["a permission", { approvals: [approval] }, "Wants to run a command"],
  ["a question", { questions: [question] }, "After sign-in"],
  ["a blocked report", { blocked: { summary: "It needs a login" } }, "Blocked: it needs an answer to go on"],
  ["a question in its text", { asks: { part: "Deploy it?", yesOrNo: true } }, "Asks you"],
];
const ask = () => host.querySelector<HTMLElement>("[data-ask]")!;
const classes = (element: Element) => [...element.classList];
const names = (selector: string) => [...ask().querySelectorAll<HTMLElement>(selector)].map((each) => each.textContent!.trim());

describe("what asks for an answer", () => {
  it.each(STATES)("%s has no box: a hairline above it and its title in the wait colour, and is a group named by that title", async (_, shown, title) => {
    await body(shown);
    expect(ask().getAttribute("role")).toBe("group");
    expect(ask().getAttribute("aria-label")).toBe(title);
    expect(classes(ask())).toEqual(expect.arrayContaining(["border-t", "border-dp-line"]));
    expect(classes(ask()).filter((each) => /^(border|rounded-.*|border-dp-wait|bg-.*)$/.test(each))).toEqual([]);
    const words = [...ask().querySelectorAll("p")].find((each) => each.textContent === title)!;
    expect(classes(words)).toContain("text-dp-wait");
  });

  it("puts its answers at the right as a dialog does, the one that goes on last", async () => {
    await body({ approvals: [approval] });
    expect(names("button")).toEqual(["Deny", "Allow for this chat", "Allow"]);
    expect(classes(ask().querySelector("code")!).filter((each) => each.startsWith("border"))).toEqual([]);
  });

  it("draws each choice in a hairline, the picked one in the accent, its radio with it, and keeps the field for one's own answer whole", async () => {
    await body({ questions: [question] });
    const choices = [...ask().querySelectorAll("label")];
    expect(choices.map((each) => each.textContent)).toEqual(options.map((each) => each.label));
    for (const choice of choices) {
      expect(classes(choice).filter((each) => /^border|has-checked:border/.test(each))).toEqual(["border", "border-dp-line", "has-checked:border-dp-accent"]);
      expect(classes(choice)).toContain("has-checked:bg-dp-accent-soft");
      expect(choice.querySelector('input[type="radio"]')).not.toBeNull();
    }
    expect(classes(ask().querySelector('input[aria-label="Something else"]')!)).toContain("shrink-0");
    expect(names("button")).toEqual(["Skip", "Answer"]);
  });

  it("scrolls its long part by itself, with its answers out of that scroll", async () => {
    for (const [shown, long] of [[STATES[0][1], "[data-approval-words]"], [STATES[1][1], "form > div"], [STATES[2][1], "[data-blocked-why]"], [STATES[3][1], "[data-asked-words]"]] as const) {
      await body(shown);
      const part = ask().querySelector(long)!;
      expect(classes(part), long).toContain("overflow-y-auto");
      expect(part.className, long).toMatch(/max-h-\[.*100cqh/);
      expect(part.querySelector("button"), long).toBeNull();
      await act(async () => root!.unmount());
      root = undefined;
    }
  });

  it("can still be reached with the engine lost, under the line that says so", async () => {
    await body({ questions: [question], link: { state: "reconnecting" } as ChatShown["link"], rows: [{ kind: "message", id: "m1", entry: { kind: "message", id: "m1", role: "user", text: "hi", streaming: false, run: 1, at: 1 } }] });
    expect(ask().closest("[data-chat-asks]")!.classList.contains("overflow-y-auto")).toBe(true);
    expect(ask().closest("[data-node-chrome]")).not.toBeNull();
  });
});
