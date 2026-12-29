import { describe, expect, it, vi } from "vitest";
import { themeStore } from "@/app/theme";
import type { TerminalPayload } from "@/nodes/types";
import type { NodeRecord } from "@/store/nodes";
import { otherAgents } from "./otherAgents";

vi.mock("@excalidraw/excalidraw", () => ({ CaptureUpdateAction: { IMMEDIATELY: "immediately", NEVER: "never" } }));

const agent = (extra: Partial<TerminalPayload> = {}): TerminalPayload => ({ title: "Codex · api", name: "Rogue", agent: "codex", cwd: "C:/code/example-project", shell: "pwsh", command: "", ...extra });
const node = (payload: TerminalPayload) => ({ workspaceId: "w1", kind: "terminal", payload }) as unknown as NodeRecord;
const workspaces = [{ id: "w1" }] as never;

describe("the agents that are no chat", () => {
  it("are the terminal agents and each Fleet as one row, with their state in the pill's words", () => {
    const nodes = {
      rogue: node(agent()),
      chat: node(agent({ name: "Hulk", agent: "claude", engine: { threadId: "t1", model: "m" } })),
      shell: node(agent({ agent: "shell" })),
      f1: { workspaceId: "w1", kind: "fleet", payload: { name: "Fleet", session: agent({ name: "Fleet", agent: "claude" }) } } as unknown as NodeRecord,
    };
    const found = otherAgents(nodes, () => false, workspaces, { rogue: { state: "running" } }, { rogue: { activity: "waiting" } } as never);
    expect(found.map((one) => [one.id, one.name, one.cli, one.state, one.tone])).toEqual([
      ["rogue", "Rogue", "Codex", "Waiting", "waiting"],
      ["f1", "Fleet", "Claude", "Stopped", "stopped"],
    ]);
    expect(found[0].mark).toContain("<svg");
    // The mark follows the theme: the vendor's colour in the dark one, the ink in the light one, and back.
    const tone = () => /data-tone="(\w+)"/.exec(otherAgents(nodes, () => false, workspaces, {}, {})[0].mark)?.[1];
    themeStore.setState({ choice: "expressive" });
    expect(tone()).toBe("brand");
    themeStore.setState({ choice: "calm" });
    expect(tone()).toBe("ink");
    themeStore.setState({ choice: "expressive" });
    expect(tone()).toBe("brand");
    expect(otherAgents(nodes, () => true, workspaces, {}, {})).toEqual([]);
  });
});
