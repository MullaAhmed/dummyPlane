import { expect, it } from "vitest";
import { readSource } from "./cssBlocks";

/** The interface's 13 px step, as components write it. */
const UI = "text-(length:--text-ui)";

/** A sentence the person reads is at the UI step; 12 px is the meta's (audit 3 F-34, F-39, verify run 1). */
it("sets the sentences a person must read at the UI step, not at 12 px", () => {
  // A question put to the person, and a plan's summary, in the mission panel: Markdown at the reading size.
  const parts = readSource("openui/plainParts.tsx");
  expect(parts).toContain(`export const COMPACT_READING = "gap-1.5 ${UI}"`);
  const reading = (file: string) => readSource(file).match(/<GeneratedText [^>]*compact reading/g) ?? [];
  expect(reading("mission/PlanView.tsx")).toHaveLength(1);
  expect([...reading("mission/MissionPanel.tsx"), ...reading("mission/PlanView.tsx")]).toHaveLength(3);
  // A missing tool's "install it" line, in a preset's carried servers and in an extension list.
  expect(readSource("agentPresets/CarriedServers.tsx")).toContain(`<span data-server-missing className="flex items-start gap-1 ${UI} text-dp-text-2">`);
  expect(readSource("canvas/ExtensionList.tsx")).toMatch(/<span id=\{reason\} className="block text-\(length:--text-ui\) text-dp-text-2">\s*\{missing\}/);
  // The empty canvas's second line, and the launch menu's footer sentence.
  expect(readSource("canvas/EmptyCanvas.tsx")).toContain(`<p className="${UI} text-dp-text-3">{starts ? t.typeOr : t.palette(`);
  // The menu's foot is one constant shared by its views (the agents, Shell, Fleet type): its sentence at the UI step.
  expect(readSource("agents/menuRows.tsx")).toMatch(new RegExp(`export const FOOT = "[^"]*border-t border-dp-line [^"]*${UI.replace(/[()]/g, "\\$&")} text-dp-text-3";`));
  expect(readSource("agents/AgentMenu.tsx")).toContain("<div className={FOOT}>");
});
