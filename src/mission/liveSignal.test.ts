// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { freeSeat, holdSeat, seatHeld } from "./active";
import { missionLiveChanged, useMissionLive } from "./liveSignal";
import { commitEnds, commitStarts, commitUnderWay } from "./sharedGroups";

/**
 * What the mission panel reads beside the mission itself (the seats held, the shared worktrees committing, the groups
 * stuck) is kept in memory and saved nowhere, so nothing re-renders when it changes: each change counts in `liveSignal`,
 * and `useMissionLive` re-renders what reads it.
 */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// `active` reads the canvas's scene (`closedNode`), which pulls Excalidraw in.
vi.mock("@excalidraw/excalidraw", () => ({}));

/** A component that reads the signal and says what it read, and how many times it rendered. */
function mountProbe() {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const reads: number[] = [];
  const Probe = () => {
    const version = useMissionLive();
    reads.push(version);
    return createElement("output", null, String(version));
  };
  act(() => root.render(createElement(Probe)));
  return { root, container, reads };
}

const mounted: { root: Root; container: HTMLElement }[] = [];
const probe = () => {
  const one = mountProbe();
  mounted.push(one);
  return one;
};

afterEach(() => {
  for (const { root, container } of mounted.splice(0)) {
    act(() => root.unmount());
    container.remove();
  }
});

describe("the live signal of a mission", () => {
  it("renders what reads it once, and not again while nothing is counted", () => {
    const { reads, container } = probe();
    expect(reads).toHaveLength(1);
    expect(container.textContent).toBe(String(reads[0]));
    act(() => undefined);
    expect(reads).toHaveLength(1);
  });

  it("re-renders a component on a change counted, with a new reading each time", () => {
    const { reads, container } = probe();
    act(() => missionLiveChanged());
    act(() => missionLiveChanged());
    expect(reads).toHaveLength(3);
    expect(reads[1]).toBe(reads[0] + 1);
    expect(reads[2]).toBe(reads[1] + 1);
    expect(container.textContent).toBe(String(reads[2]));
  });

  it("re-renders on a seat held for a new agent on its way, and on that seat freed", () => {
    const { reads } = probe();
    act(() => holdSeat("live-fleet", "Docs"));
    expect(seatHeld("live-fleet", "Docs")).toBe(true);
    expect(reads).toHaveLength(2);
    act(() => freeSeat("live-fleet", "Docs"));
    expect(seatHeld("live-fleet", "Docs")).toBe(false);
    expect(reads).toHaveLength(3);
  });

  it("re-renders on a shared worktree's commit that starts, and on its end", () => {
    const { reads } = probe();
    act(() => commitStarts("C:/w/live-shared"));
    expect(commitUnderWay("C:/w/live-shared")).toBe(true);
    expect(reads).toHaveLength(2);
    act(() => commitEnds("C:/w/live-shared"));
    expect(commitUnderWay("C:/w/live-shared")).toBe(false);
    expect(reads).toHaveLength(3);
  });

  it("re-renders every component that reads it, once per change", () => {
    const first = probe();
    const second = probe();
    act(() => holdSeat("live-fleet-two", "Docs"));
    act(() => freeSeat("live-fleet-two", "Docs"));
    expect(first.reads).toHaveLength(3);
    expect(second.reads).toHaveLength(3);
    expect(first.reads[first.reads.length - 1]).toBe(second.reads[second.reads.length - 1]);
  });

  it("stops rendering a component once it is gone", () => {
    const one = probe();
    const { root, reads, container } = one;
    act(() => root.unmount());
    container.remove();
    mounted.splice(mounted.indexOf(one), 1);
    const seen = reads.length;
    act(() => missionLiveChanged());
    act(() => commitStarts("C:/w/live-gone"));
    act(() => commitEnds("C:/w/live-gone"));
    expect(reads).toHaveLength(seen);
  });
});
