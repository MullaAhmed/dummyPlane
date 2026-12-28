// @vitest-environment happy-dom
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import type { Question } from "@/engine/requests";
import { ANSWER_HOLD_MS } from "@/lib/answerHold";
import { clickAt, enterOn, enterUp, wait } from "@/lib/answerHold.testkit";
import { ChatBody } from "./ChatBody";
import type { ShownApproval } from "./shown";
import { actionsOf, shownOf } from "./testShape";

vi.mock("@excalidraw/excalidraw", () => ({}));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const READ = ANSWER_HOLD_MS + 60;
const asks = (id: string): ShownApproval => ({ id, kind: "command", text: `run ${id}`, cut: false, hidden: [] });
const question = (requestId: string): Question => ({
  requestId,
  threadId: "t1",
  viaMessage: false,
  questions: [{ id: "where", header: "", question: `Where, ${requestId}?`, options: [{ label: "Here", value: "here" }] }],
});

let root: Root | undefined;
let answered: [string, unknown][] = [];

/** A chat with requests in line: an answered one goes at once, and the next stands in its place. */
function Chat({ approvals: first = [], questions: asked = [] }: { approvals?: ShownApproval[]; questions?: Question[] }) {
  const [approvals, setApprovals] = useState(first);
  const [questions, setQuestions] = useState(asked);
  const actions = {
    ...actionsOf(),
    answer: async (id: string, decision: unknown) => {
      answered.push([id, decision]);
      setApprovals((all) => all.filter((one) => one.id !== id));
      return true;
    },
    dismissQuestion: async ({ requestId }: Question) => {
      answered.push([requestId, "skip"]);
      setQuestions((all) => all.filter((one) => one.requestId !== requestId));
      return true;
    },
  };
  return <ChatBody shown={shownOf({ approvals, questions })} actions={actions as ReturnType<typeof actionsOf>} />;
}

async function open(props: Parameters<typeof Chat>[0]) {
  answered = [];
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(<Chat {...props} />));
}
afterEach(async () => {
  await act(async () => root?.unmount());
  document.body.replaceChildren();
});
const button = (text: string) => [...document.querySelectorAll<HTMLButtonElement>("[data-ask] button")].find((each) => each.textContent?.trim() === text)!;

it("a double click on Allow answers the request that was read, and not the next", async () => {
  await open({ approvals: [asks("a1"), asks("a2")] });
  await wait(READ);
  await clickAt(button("Allow"), 1);
  await clickAt(button("Allow"), 2);
  expect(answered).toEqual([["a1", "accept"]]);
  expect(document.body.textContent).toContain("run a2");
  // Shown as not ready and said so, in its place, still reachable; then it can be answered.
  expect([button("Allow").getAttribute("aria-disabled"), button("Allow").disabled]).toEqual(["true", false]);
  await wait(READ);
  expect(button("Allow").hasAttribute("aria-disabled")).toBe(false);
  await clickAt(button("Allow"), 1);
  expect(answered).toEqual([["a1", "accept"], ["a2", "accept"]]);
});

it("a slow second click, let through by the clock, is still the rest of the first", async () => {
  await open({ approvals: [asks("a1"), asks("a2")] });
  await wait(READ);
  await clickAt(button("Allow"), 1);
  await wait(READ);
  await clickAt(button("Allow"), 2);
  expect(answered).toHaveLength(1);
});

it("a double click on Deny refuses one", async () => {
  await open({ approvals: [asks("a1"), asks("a2")] });
  await wait(READ);
  await clickAt(button("Deny"), 1);
  await clickAt(button("Deny"), 2);
  expect(answered).toEqual([["a1", "decline"]]);
});

it("Enter held down answers one, however long, and a new press the next", async () => {
  await open({ approvals: [asks("a1"), asks("a2")] });
  await wait(READ);
  await enterOn(button("Allow"));
  await enterOn(button("Allow"), true);
  await wait(READ);
  await enterOn(button("Allow"), true);
  expect(answered).toHaveLength(1);
  await enterUp();
  await enterOn(button("Allow"));
  expect(answered).toEqual([["a1", "accept"], ["a2", "accept"]]);
});

it("a double click on Skip lets one question go, and the approval's second click no question", async () => {
  await open({ approvals: [asks("a1")], questions: [question("q1"), question("q2")] });
  await wait(READ);
  await clickAt(button("Allow"), 1);
  await clickAt(button("Skip"), 2);
  expect(answered).toEqual([["a1", "accept"]]);
  await wait(READ);
  await clickAt(button("Skip"), 1);
  await clickAt(button("Skip"), 2);
  expect(answered).toEqual([["a1", "accept"], ["q1", "skip"]]);
});
