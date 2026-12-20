// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import { ChatBody } from "./ChatBody";
import { chatWord } from "./chatWord";
import type { ChatShown } from "./shown";
import { actionsOf, shownOf } from "./testShape";

vi.mock("@excalidraw/excalidraw", () => ({}));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let actions: ReturnType<typeof actionsOf>;
const $ = <T extends HTMLElement = HTMLElement>(selector: string) => document.body.querySelector<T>(selector);
const press = (selector: string) => act(async () => $(selector)!.click());
const draw = (refusal: ChatShown["refusal"], more: Partial<ChatShown> = {}) =>
  act(async () =>
    root.render(
      <TooltipProvider>
        <ChatBody shown={shownOf({ refusal, ...more })} actions={actions} />
      </TooltipProvider>,
    ),
  );
const GONE: ChatShown["refusal"] = { missing: [{ kind: "skill", name: "review" }, { kind: "mcpServer", name: "docs" }], why: null };

beforeEach(() => {
  actions = actionsOf();
  root = createRoot(document.body.appendChild(document.createElement("div")));
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
});

it("names each thing that is missing, and the chat's word is Waiting", async () => {
  await draw(GONE);
  expect([...document.body.querySelectorAll<HTMLElement>("[data-missing]")].map((row) => row.textContent)).toEqual(["Skillreview", "Serverdocs"]);
  expect(chatWord(shownOf({ refusal: GONE })).tone).toBe("waiting");
  expect(chatWord(shownOf()).tone).not.toBe("waiting");
});

it("goes on without them on that press alone", async () => {
  await draw(GONE);
  expect(actions.goOnWithout).not.toHaveBeenCalled();
  expect($("[data-go-on]")!.textContent).toBe("Go on without them");
  await press("[data-go-on]");
  expect(actions.goOnWithout).toHaveBeenCalledOnce();
  expect(actions.tryPicksAgain).not.toHaveBeenCalled();
});

it("stands, and says so, when a press changed nothing", async () => {
  actions.tryPicksAgain.mockResolvedValue(false);
  await draw(GONE);
  await press("[data-try-picks]");
  expect($('[data-ask="refusal"]')!.textContent).toContain("Not yet");
  expect($<HTMLButtonElement>("[data-try-picks]")!.disabled).toBe(false);
});

it("says why when nothing can be left out, and offers only another try", async () => {
  await draw({ missing: [], why: "its preset Reviewer could not be read" });
  expect($('[data-ask="refusal"]')!.textContent).toContain("its preset Reviewer could not be read");
  expect($("[data-go-on]")).toBeNull();
  expect($("[data-try-picks]")).not.toBeNull();
});

it("is none in a chat that has all it was given", async () => {
  await draw(undefined);
  expect($('[data-ask="refusal"]')).toBeNull();
});
