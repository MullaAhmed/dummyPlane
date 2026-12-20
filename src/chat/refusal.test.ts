import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { refusals, setRefusal, type Refusal } from "@/engine/together/choices";
import { answerRefusal } from "./refusal";

vi.mock("@excalidraw/excalidraw", () => ({}));
const GONE: Refusal = { missing: [{ kind: "skill", name: "review" }], why: null, text: "the skill review is gone" };
const now = () => refusals.getState().byNode.n1;
/** As `applyChoices` does: it forgets the refusal first, then finds out. */
const tries = (then: () => boolean) => async () => {
  setRefusal("n1", null);
  await Promise.resolve();
  return then();
};

beforeEach(() => setRefusal("n1", GONE));
afterEach(() => setRefusal("n1", null));

it("is over once it was taken", async () => {
  expect(await answerRefusal("n1", tries(() => true))).toBe("done");
  expect(now()).toBeUndefined();
});

it("says what is still missing, as it is refused now", async () => {
  const other: Refusal = { ...GONE, missing: [{ kind: "plugin", name: "kit" }] };
  expect(await answerRefusal("n1", tries(() => (setRefusal("n1", other), false)))).toBe("missing");
  expect(now()).toBe(other);
});

it("is asked again when the chat was at work: the engine's side had forgotten it", async () => {
  expect(await answerRefusal("n1", tries(() => false))).toBe("later");
  expect(now()).toBe(GONE);
});

it("takes one answer at a time, from the card and the chat view alike", async () => {
  const how = vi.fn(tries(() => false));
  const answers = [answerRefusal("n1", how), answerRefusal("n1", how)];
  expect(await Promise.all(answers)).toEqual(["later", "later"]);
  expect(how).toHaveBeenCalledOnce();
});
