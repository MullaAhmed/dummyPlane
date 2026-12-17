import { messages } from "@/i18n";
import { refused, said, type ToolResult } from "@/mcp/agentTools";
import { cutWhole } from "@/lib/cut";
import { readAgentSkill, listAgentSkills } from "./ipc";
import { skillMessages } from "@/mcp/skillMessages";
import { SKILL_FOLDERS, SKILL_SOURCES, type SkillSource } from "./types";

/*
 * The agents' `skills` and `skill` tools (docs/design/skills.md): the project's skills, every folder's, listed and read
 * in the project of the caller's own node. Read-only: writing a skill is the user's, in Settings › Skills or by
 * accepting a suggestion. They are how a CLI that cannot take dummyPlane's skills as a plugin of its session reads them.
 */

export const SKILL_TOOLS: ReadonlySet<string> = new Set(["skills", "skill"]);

/** Protects the agent's context: a longer SKILL.md is cut, and says so. */
const MAX_CHARS = 100_000;

const t = () => messages(skillMessages);

/** Their specs: offered to an agent and a Fleet, beside the notes and the memory. */
export function skillToolSpecs() {
  const m = t();
  return [
    { name: "skills", description: m.listDescription, inputSchema: { type: "object", properties: {} } },
    {
      name: "skill",
      description: m.readDescription,
      inputSchema: {
        type: "object",
        properties: { name: { type: "string", description: m.name }, folder: { type: "string", description: m.folder } },
        required: ["name"],
      },
    },
  ];
}

const flat = (text: string) => text.replace(/\s+/g, " ").trim();

async function list(nodeId: string): Promise<ToolResult> {
  const m = t();
  const { skills, skipped } = await listAgentSkills(nodeId);
  if (skills.length === 0) return said(skipped ? `${m.none}\n${m.skipped(skipped)}` : m.none);
  const lines = [m.header(skills.length)];
  for (const source of SKILL_SOURCES) {
    const own = skills.filter((skill) => skill.source === source);
    if (own.length === 0) continue;
    lines.push("", m.folderLine(SKILL_FOLDERS[source], source));
    if (source === "dummyplane") lines.push(m.ownNote);
    for (const skill of own) lines.push(skill.description ? `- ${skill.name}: ${flat(skill.description)}` : `- ${skill.name}`);
  }
  if (skipped) lines.push("", m.skipped(skipped));
  return said(lines.join("\n"));
}

async function read(nodeId: string, name: string, source: SkillSource | null): Promise<ToolResult> {
  const m = t();
  const skill = await readAgentSkill(nodeId, name, source);
  const text = skill.text.length > MAX_CHARS ? `${cutWhole(skill.text, MAX_CHARS)}\n${m.cut(MAX_CHARS)}` : skill.text;
  const tail = [m.where(skill.path)];
  if (skill.files.length) tail.push(m.filesHeader(skill.files.length), ...skill.files.map((file) => `- ${file}`));
  return said(`${text.trimEnd()}\n\n${tail.join("\n")}`);
}

/** The tools `skills` (the list) and `skill` (one whole); undefined for another tool. */
export async function skillTool(nodeId: string, name: string, args: Record<string, unknown>): Promise<ToolResult | undefined> {
  if (!SKILL_TOOLS.has(name)) return undefined;
  const m = t();
  try {
    if (name === "skills") return await list(nodeId);
    // A Claude session knows its own as `dummyplane:<name>`: the prefix is no part of the folder's name.
    const raw = typeof args.name === "string" ? args.name.trim().replace(/^dummyplane:/, "") : "";
    if (!raw) return refused(m.noName);
    const folder = typeof args.folder === "string" ? args.folder.trim() : "";
    if (folder && !(SKILL_SOURCES as readonly string[]).includes(folder)) return refused(m.badFolder(folder));
    return await read(nodeId, raw, folder ? (folder as SkillSource) : null);
  } catch (error) {
    return refused(error instanceof Error ? error.message : String(error));
  }
}
