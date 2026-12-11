import CHOOSE from "./skills/choose/SKILL.md?raw";
import RESEARCH from "./skills/research/SKILL.md?raw";

/**
 * dummyPlane's two guides to agent presets, shipped as the output guide is (`@/openui/kit/guide`): a SKILL.md bundled
 * with the app and answered by an MCP tool (preset_guide, `@/mcp/presetTools`), never installed in `~/.claude` nor in a
 * repo's `.claude`. `choose`: which preset a sub-task takes in spawn_agent. `research`: researching better skills,
 * plugins, MCP servers and models for a preset on the web, and proposing them.
 */

export const PRESET_GUIDE_TOPICS = ["choose", "research"] as const;
export type PresetGuideTopic = (typeof PRESET_GUIDE_TOPICS)[number];

/** A SKILL.md without the front matter that makes it a skill; Git may check it out with CRLF. */
export const skillBody = (text: string) =>
  text
    .replace(/\r\n/g, "\n")
    .replace(/^---\n[\s\S]*?\n---\n+/, "")
    .trim();

const GUIDES: Record<PresetGuideTopic, string> = { choose: skillBody(CHOOSE), research: skillBody(RESEARCH) };

/** What preset_guide answers for a topic. */
export const presetGuide = (topic: PresetGuideTopic): string => `${GUIDES[topic]}\n`;
