import { expect, it } from "vitest";
import { errorOver, type Standing } from "./errorOver";

const asked: Standing = { threadId: "t", run: "r1", approval: false, question: "10:00" };

it("keeps what went wrong while the question it was said over waits", () => {
  expect(errorOver(asked, asked)).toBe(false);
  expect(errorOver(asked, { ...asked, approval: true })).toBe(false);
});

it("ends it once the question or the permission is settled, or the next one is asked", () => {
  expect(errorOver(asked, { ...asked, question: null })).toBe(true);
  expect(errorOver(asked, { ...asked, question: "10:05" })).toBe(true);
  expect(errorOver({ ...asked, approval: true }, asked)).toBe(true);
});

it("ends it when the next run begins, not when the one under way ends", () => {
  const rest = { ...asked, question: null };
  expect(errorOver(rest, { ...rest, run: null })).toBe(false);
  expect(errorOver({ ...rest, run: null }, { ...rest, run: "r2" })).toBe(true);
});

it("says nothing of another thread", () => {
  expect(errorOver(asked, { ...asked, threadId: "u", question: null })).toBe(false);
});
