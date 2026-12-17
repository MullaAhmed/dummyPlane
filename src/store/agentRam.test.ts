import { beforeEach, describe, expect, it } from "vitest";
import { agentRamStore, LARGE_RAM } from "./agentRam";

const MB = 1024 ** 2;
const GB = 1024 ** 3;
const { apply, remove } = agentRamStore.getState();
const shown = () => agentRamStore.getState().shown;

beforeEach(() => agentRamStore.setState(agentRamStore.getInitialState()));

describe("the memory each agent's chip shows", () => {
  it("is the same object from one sample to the next while it says the same", () => {
    apply([{ nodeId: "a", bytes: 1.91 * GB }, { nodeId: "b", bytes: 400 * MB }]);
    const before = shown();
    expect(before).toEqual({ a: { text: "1.9 GB", large: false }, b: { text: "400 MB", large: false } });
    // A few megabytes more or less change no figure: nothing to draw again.
    apply([{ nodeId: "a", bytes: 1.93 * GB }, { nodeId: "b", bytes: 403 * MB }]);
    expect(shown()).toBe(before);
    expect(agentRamStore.getState().samples).toBe(2);
    // One changes: the other keeps its own.
    apply([{ nodeId: "a", bytes: 2.4 * GB }, { nodeId: "b", bytes: 403 * MB }]);
    expect(shown().a).toEqual({ text: "2.4 GB", large: false });
    expect(shown().b).toBe(before.b);
  });

  it("is large from LARGE_RAM on", () => {
    apply([{ nodeId: "a", bytes: LARGE_RAM - 1 }, { nodeId: "b", bytes: LARGE_RAM }]);
    expect([shown().a.large, shown().b.large]).toEqual([false, true]);
    // The same figure, on either side of it: still a change to draw.
    expect(shown().a.text).toBe(shown().b.text);
  });

  it("goes with the agent: one a sample no longer names, one whose process ended", () => {
    apply([{ nodeId: "a", bytes: GB }, { nodeId: "b", bytes: GB }]);
    apply([{ nodeId: "a", bytes: GB }]);
    expect(Object.keys(shown())).toEqual(["a"]);
    const before = shown();
    remove("nobody");
    expect(shown()).toBe(before);
    remove("a");
    expect(shown()).toEqual({});
  });
});
