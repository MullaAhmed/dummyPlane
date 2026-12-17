// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { GRACE_MS } from "@/components/EmptyState";
import { beginBoot, bootStore, endBoot, holdInput } from "./boot";
import { BootCard } from "./BootCard";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.useFakeTimers();
  bootStore.setState({ boots: {} });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
});

const card = () => host.querySelector("[data-boot-card]");

it("says the CLI starts once the grace is over, then what was typed meanwhile, and goes when its prompt is up", async () => {
  await act(async () => root.render(<BootCard nodeId="t" agent="claude" />));
  expect(card()).toBeNull();
  let token = 0;
  await act(async () => void (token = beginBoot("t")));
  // A start quicker than the grace shows nothing.
  expect(card()).toBeNull();
  await act(async () => void vi.advanceTimersByTime(GRACE_MS));
  expect(card()?.getAttribute("role")).toBe("status");
  expect(card()?.textContent).toContain("Starting Claude");
  expect(card()?.textContent).toContain("What you type goes in once it is ready");
  await act(async () => void ["g", "o"].forEach((key) => holdInput("t", key)));
  expect(card()?.textContent).toContain("Goes in once it is ready: go");
  // Clicks go through it to the terminal under it.
  expect(card()?.className).toContain("pointer-events-none");
  await act(async () => void endBoot("t", token, "gone"));
  expect(card()).toBeNull();
  // The next start has its own grace: a quick one shows nothing either.
  await act(async () => void (token = beginBoot("t")));
  expect(card()).toBeNull();
  await act(async () => void vi.advanceTimersByTime(GRACE_MS));
  expect(card()?.textContent).toContain("Starting Claude");
});
