import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(join(__dirname, "..", path), "utf8");
const gate = JSON.parse(read("t3/gate.json")) as { rpc: Record<string, string>; commands: Record<string, string> };
const tags = JSON.parse(read("t3/rpc-tags.json")) as object;
const manifest = JSON.parse(read("t3/manifest.json")) as {
  overrides: Record<string, unknown>;
  patches: Record<string, { edits: [string, string][] }>;
};

describe("no report reaches upstream's team", () => {
  it("every feedback or telemetry method of the engine is refused, a new release's too", () => {
    const named = JSON.stringify(tags).match(/"[^"]*(feedback|telemetry\.|analytics|report(Bug|Issue))[^"]*"/gi) ?? [];
    expect(named).toContain('"agentFeedback.answerRequest"');
    for (const tag of named.map((quoted) => quoted.slice(1, -1))) {
      expect(gate.rpc[tag] ?? gate.commands[tag] ?? "refuse", tag).toBe("refuse");
    }
  });

  it("the client draws no card and offers no setting for it", () => {
    const card = "apps/web/src/components/chat/FeedbackRequestCard.tsx";
    expect(manifest.overrides).toHaveProperty([card]);
    expect(read(`src/t3-overrides/${card}`)).toMatch(/\): null \{\s+return null;/);
    const settings = "apps/web/src/components/settings/";
    expect(manifest.patches[`${settings}LabsSettingsPanel.tsx`]?.edits[0]?.[0]).toContain("<AgentFeedbackRow />");
    expect(manifest.patches[`${settings}useAvailableSettingsSearchItems.ts`]?.edits[0]?.[1]).toContain(
      "hasAgentFeedbackEnvironment: false",
    );
  });
});
