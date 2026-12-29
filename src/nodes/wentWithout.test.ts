import { beforeEach, describe, expect, it } from "vitest";
import { cloneTerminalPayload } from "@/agents/clone";
import { switchedAgent } from "@/nodes/terminal/launch";
import { nodesStore, sessionOf } from "@/store/nodes";
import { readTerminalPayload, type TerminalPayload } from "./types";
import { keepWentWithout } from "./wentWithout";

const kept = () => {
  const { wentWithout, withoutRefuses, withoutFault } = sessionOf(nodesStore.getState().nodes.a) ?? {};
  return [wentWithout, withoutRefuses, withoutFault];
};

beforeEach(() => nodesStore.setState({ nodes: { a: { workspaceId: "w", kind: "terminal", payload: { title: "a", agent: "claude" } } } as never }));

describe("what a start went without", () => {
  it("is set and cleared as one", () => {
    keepWentWithout("a", { line: 'hook "Stop"', refuses: true, fault: true });
    expect(kept()).toEqual(['hook "Stop"', true, true]);
    keepWentWithout("a", { line: 'skill "x"', refuses: false, fault: false });
    expect(kept()).toEqual(['skill "x"', undefined, undefined]);
    keepWentWithout("a", { line: null, refuses: true, fault: true });
    expect(kept()).toEqual([undefined, undefined, undefined]);
  });

  it("says a look that git cut short with or without a line", () => {
    const unsearched = () => sessionOf(nodesStore.getState().nodes.a)?.skillsUnsearched;
    keepWentWithout("a", { line: null, unsearched: true });
    expect([unsearched(), ...kept()]).toEqual([true, undefined, undefined, undefined]);
    keepWentWithout("a", { line: 'skill "x"', unsearched: false });
    expect([unsearched(), kept()[0]]).toEqual([undefined, 'skill "x"']);
    expect(readTerminalPayload({ title: "a", agent: "claude", cwd: "C:/code", skillsUnsearched: true })).toMatchObject({ skillsUnsearched: true });
  });

  it("goes from a card that still carries it from an older start, a Fleet's too, at the next one that finds nothing", () => {
    const old = { wentWithout: 'skill "audit"', withoutRefuses: true as const, withoutFault: true as const, skillsUnsearched: true as const };
    const saved = readTerminalPayload({ title: "a", agent: "claude", cwd: "C:/code", ...old })!;
    expect(saved).toMatchObject(old);
    nodesStore.setState({ nodes: { a: { workspaceId: "w", kind: "terminal", payload: saved }, f: { workspaceId: "w", kind: "fleet", payload: { name: "f", session: saved } } } } as never);
    for (const id of ["a", "f"]) {
      // As Rust says it of a start with nothing for the person (`WithoutEvent`).
      keepWentWithout(id, { line: null, refuses: false, fault: false, unsearched: false });
      const left = JSON.parse(JSON.stringify(sessionOf(nodesStore.getState().nodes[id]))) as object;
      for (const field of Object.keys(old)) expect(left).not.toHaveProperty(field);
    }
  });

  it("writes nothing when nothing changed", () => {
    keepWentWithout("a", { line: 'skill "x"', fault: true });
    const before = nodesStore.getState().nodes;
    keepWentWithout("a", { line: 'skill "x"', refuses: false, fault: true });
    expect(nodesStore.getState().nodes).toBe(before);
  });

  it("comes back from the store, and goes with neither a copy nor another agent", () => {
    const all = { wentWithout: 'skill "x"', withoutRefuses: true as const, withoutFault: true as const };
    const read = (more: object) => readTerminalPayload({ title: "a", agent: "claude", cwd: "C:/code", ...more })!;
    expect(read(all)).toMatchObject(all);
    // Nothing is said of a start that lacked nothing.
    expect(read({ withoutRefuses: true, withoutFault: true })).not.toHaveProperty("withoutFault");
    for (const next of [cloneTerminalPayload(read(all), "b"), { ...read(all), ...switchedAgent(read(all), "codex") } as TerminalPayload]) {
      expect([next.wentWithout, next.withoutRefuses, next.withoutFault]).toEqual([undefined, undefined, undefined]);
    }
  });
});
