import { describe, expect, it } from "vitest";
import { readSource } from "@/theme/cssBlocks";
import { frameStyle } from "./frame";

describe("frameStyle", () => {
  it("frames a node with a neutral hairline, not its agent's tint, and no glow", () => {
    const style = frameStyle(false, false);
    expect(style.border).toBe("1px solid var(--dp-line)");
    expect(style.boxShadow).toBeUndefined();
  });

  it("puts a selected node in a single ink frame, waiting or not: its outline lies on its border, no second line, no glow", () => {
    for (const waiting of [false, true]) {
      const style = frameStyle(true, waiting);
      expect(style.border).toBe("1px solid var(--dp-select-inner)");
      // Dark: over the border and the 1px out of it, where Excalidraw's own box is drawn: one stroke, no gap. Light: outside it.
      expect([style.outline, style.outlineOffset]).toEqual(["2px solid var(--dp-accent)", "var(--dp-select-offset)"]);
      expect(style.boxShadow).toBeUndefined();
    }
  });

  it("dots the Decider's hairline, as its wires are, in the same colours and no glow: its kind, not its identity", () => {
    expect(frameStyle(false, false, true).border).toBe("1px dotted var(--dp-line)");
    expect(frameStyle(true, false, true).border).toBe("1px dotted var(--dp-accent)");
    expect(frameStyle(false, true, true)).toEqual({ border: "1px dotted var(--dp-wait)" });
  });

  it("gives a waiting node a hairline in the wait colour, without a halo", () => {
    const style = frameStyle(false, true);
    expect(style.border).toBe("1px solid var(--dp-wait)");
    expect(style.boxShadow).toBeUndefined();
  });
});

it("draws no waiting glow over a terminal or a fleet any more", () => {
  for (const file of ["nodes/terminal/TerminalNode.tsx", "nodes/fleet/FleetNode.tsx", "nodes/terminal/frame.ts"]) {
    expect(readSource(file), file).not.toMatch(/WAITING_GLOW|inset 0 0 28px/);
  }
});
