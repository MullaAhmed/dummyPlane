import { hasPresets } from "@/agents/capabilities";
import { canInstallPlugin } from "@/agentPresets/installPlugin";
import { projectOfNode } from "@/agentPresets/launch";
import { proposedPreset } from "@/agentPresets/proposals";
import { agentPresetsStore, PresetError } from "@/agentPresets/store";
import { fleetTypesStore } from "@/fleetTypes/store";
import { messages } from "@/i18n";
import type { AgentId } from "@/ipc/pty";
import { aboutOf, factNamed } from "@/memory/facts";
import { MAX_FACT_CHARS, memoryAgent, type Fact } from "@/memory/ipc";
import { readLevel, type Level } from "@/mission/router";
import { nodeNameOf, nodesStore, terminalOf } from "@/store/nodes";
import { draftFingerprint, isEmptyKit, memoryItemFingerprint, sameKit } from "@/suggestions/fingerprint";
import { projectSkillNames } from "@/suggestions/skillsAdapter";
import { fileSuggestion, loadSuggestions } from "@/suggestions/store";
import { MAX_WAITING, type Draft, type FactRef, type MemoryItem, type MemoryItemState, type PhaseDraft, type RoleDraft, type SuggestionKind } from "@/suggestions/types";
import { refused, said, type ToolResult } from "./agentTools";
import { presetRefusal } from "./presetTools";
import { suggestMessages } from "./suggestMessages";

/**
 * `suggest` (docs/design/suggestions.md): an agent suggests that something become part of the project's harness, a
 * preset, a fleet type, a skill, a plugin or memory edits. It only files a suggestion in the user's inbox; nothing is
 * created before their Accept. A preset suggestion is checked as `create_preset` is; one waiting, dismissed or already in
 * place is refused. Every role with an agent's tools has it (an agent, a Fleet), not a Manager nor a Decider.
 */

const t = () => messages(suggestMessages);

export const SUGGEST_TOOLS: ReadonlySet<string> = new Set(["suggest"]);

const KINDS = ["preset", "fleet_type", "skill", "plugin", "memory"] as const;
type ToolKind = (typeof KINDS)[number];
const KIND_OF: Record<ToolKind, SuggestionKind> = { preset: "preset", fleet_type: "fleetType", skill: "skill", plugin: "plugin", memory: "memory" };

const LEVEL_IN: Record<string, Level> = { low: "faible", medium: "moyen", high: "eleve", extreme: "extreme" };

const MAX_TITLE = 120;
const MAX_WHY = 400;
const MAX_TEXT = 20_000;
const MAX_LINE = 200;
const MAX_EVIDENCE = 10;
const SKILL_NAME = /^[a-z0-9]+(-[a-z0-9]+)*$/;

export function suggestTools() {
  const d = t().tool;
  const names = (description: string) => ({ type: "array", items: { type: "string" }, description });
  return [
    {
      name: "suggest",
      description: d.description,
      inputSchema: {
        type: "object",
        properties: {
          kind: { type: "string", enum: [...KINDS], description: d.kind },
          title: { type: "string", maxLength: MAX_TITLE, description: d.title },
          why: { type: "string", maxLength: MAX_WHY, description: d.why },
          evidence: { ...names(d.evidence), maxItems: MAX_EVIDENCE },
          name: { type: "string", description: d.name },
          description: { type: "string", description: d.oneLine },
          skills: names(d.skills),
          plugins: names(d.plugins),
          mcp_servers: names(d.mcpServers),
          instructions: { type: "string", description: d.instructions },
          roles: {
            type: "array",
            description: d.roles,
            items: {
              type: "object",
              properties: {
                name: { type: "string" },
                description: { type: "string" },
                skills: { type: "array", items: { type: "string" } },
                plugins: { type: "array", items: { type: "string" } },
                mcp_servers: { type: "array", items: { type: "string" } },
                level: { type: "string", enum: Object.keys(LEVEL_IN) },
                max_at_once: { type: "integer", minimum: 1 },
              },
              required: ["name"],
            },
          },
          phases: {
            type: "array",
            description: d.phases,
            items: { type: "object", properties: { title: { type: "string" }, goal: { type: "string" }, roles: { type: "array", items: { type: "string" } } }, required: ["title"] },
          },
          playbook: { type: "string", description: d.playbook },
          body: { type: "string", description: d.body },
          plugin: { type: "string", description: d.plugin },
          memory: {
            type: "array",
            description: d.memory,
            items: {
              type: "object",
              properties: {
                op: { type: "string", enum: ["add", "merge", "forget", "instructions"] },
                text: { type: "string" },
                about: { type: "string" },
                name: { type: "string" },
                names: { type: "array", items: { type: "string" } },
                why: { type: "string" },
              },
              required: ["op"],
            },
          },
        },
        required: ["kind", "title", "why"],
      },
    },
  ];
}

/** A refusal while reading the arguments: thrown, caught once by `suggest`. */
class Refusal extends Error {}
const refuse = (text: string): never => {
  throw new Refusal(text);
};

type Args = Record<string, unknown>;

/** A text argument, trimmed: "" when left out; refused when not text or past `max`. */
function textArg(args: Args, key: string, max: number, label = key): string {
  const raw = args[key];
  if (raw === undefined || raw === null) return "";
  if (typeof raw !== "string") return refuse(t().refused.field(label));
  const value = raw.trim();
  if (value.length > max) refuse(t().refused.tooLong(label, max));
  return value;
}

/** A list of names: trimmed, without blanks or doubles; [] when left out. */
function namesArg(args: Args, key: string): string[] {
  const raw = args[key];
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw) || raw.some((v) => typeof v !== "string")) return refuse(t().refused.field(key));
  return [...new Set((raw as string[]).map((v) => v.trim()).filter(Boolean))];
}

const objects = (args: Args, key: string): Args[] => {
  const raw = args[key];
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw) || raw.some((v) => typeof v !== "object" || v === null || Array.isArray(v))) return refuse(t().refused.field(key));
  return raw as Args[];
};

const kitArgs = (args: Args) => ({ skills: namesArg(args, "skills"), plugins: namesArg(args, "plugins"), mcpServers: namesArg(args, "mcp_servers") });

function levelArg(raw: unknown): Level | null {
  if (raw === undefined || raw === null || raw === "") return null;
  const level = typeof raw === "string" ? (LEVEL_IN[raw.trim().toLowerCase()] ?? readLevel(raw)) : undefined;
  return level ?? refuse(t().refused.field("level"));
}

/** The caller's CLI when it takes presets, else the one presets are made for first. */
function presetAgentOf(nodeId: string): AgentId {
  const agent = terminalOf(nodesStore.getState().nodes[nodeId])?.agent;
  return agent && hasPresets(agent) ? agent : "claude";
}

async function presetDraft(projectId: string, nodeId: string, args: Args): Promise<Draft> {
  const name = textArg(args, "name", 80) || refuse(t().refused.field("name"));
  const draft = { kind: "preset" as const, name, agent: presetAgentOf(nodeId), ...kitArgs(args), instructions: textArg(args, "instructions", MAX_TEXT) };
  await agentPresetsStore.getState().load(projectId);
  if (agentPresetsStore.getState().status[projectId] !== "ready") refuse(t().refused.unread);
  try {
    proposedPreset({ projectId, kind: "create", change: { name, agent: draft.agent, skills: draft.skills, plugins: draft.plugins, mcpServers: draft.mcpServers, instructions: draft.instructions } });
  } catch (error) {
    if (error instanceof PresetError) refuse(t().refused.preset(presetRefusal(error)));
    throw error;
  }
  const twin = isEmptyKit(draft) ? undefined : agentPresetsStore.getState().list(projectId).find((p) => p.agent === draft.agent && sameKit(p, draft));
  if (twin) refuse(t().refused.exists(twin.name));
  return draft;
}

async function fleetTypeDraft(projectId: string, args: Args): Promise<Draft> {
  const name = textArg(args, "name", 80) || refuse(t().refused.field("name"));
  const roles: RoleDraft[] = objects(args, "roles").map((role) => {
    const roleName = textArg(role, "name", 40, "roles.name") || refuse(t().refused.field("roles.name"));
    const most = role.max_at_once;
    if (most !== undefined && most !== null && !(typeof most === "number" && Number.isInteger(most) && most >= 1)) refuse(t().refused.field("roles.max_at_once"));
    return { name: roleName, description: textArg(role, "description", 1_000, "roles.description"), ...kitArgs(role), level: levelArg(role.level), maxAtOnce: typeof most === "number" ? most : null };
  });
  if (roles.length === 0) refuse(t().refused.noRoles);
  const phases: PhaseDraft[] = objects(args, "phases").map((phase) => ({
    title: textArg(phase, "title", 80, "phases.title") || refuse(t().refused.field("phases.title")),
    goal: textArg(phase, "goal", 1_000, "phases.goal"),
    roles: namesArg(phase, "roles"),
  }));
  await fleetTypesStore.getState().load(projectId);
  const twin = fleetTypesStore.getState().byName(projectId, name);
  if (twin) refuse(t().refused.exists(twin.name));
  return { kind: "fleetType", name, description: textArg(args, "description", 300), playbook: textArg(args, "playbook", MAX_TEXT), roles, phases };
}

async function skillDraft(projectId: string, args: Args): Promise<Draft> {
  const name = textArg(args, "name", 64);
  if (!SKILL_NAME.test(name)) refuse(t().refused.badSkillName(name));
  const body = textArg(args, "body", MAX_TEXT) || refuse(t().refused.field("body"));
  if ((await projectSkillNames(projectId)).includes(name)) refuse(t().refused.exists(name));
  return { kind: "skill", name, description: textArg(args, "description", 300), body };
}

function pluginDraft(args: Args): Draft {
  const plugin = textArg(args, "plugin", 200);
  if (!plugin || !canInstallPlugin(plugin)) refuse(t().refused.badPlugin(plugin));
  return { kind: "plugin", plugin };
}

async function memoryDraft(nodeId: string, args: Args): Promise<Draft> {
  const edits = objects(args, "memory");
  if (edits.length === 0) refuse(t().refused.field("memory"));
  const { facts } = await memoryAgent(nodeId);
  const ref = (raw: unknown): FactRef => {
    const name = typeof raw === "string" ? raw.trim() : "";
    const fact: Fact | undefined = name ? factNamed(facts, name) : undefined;
    return fact ? { name: fact.name, version: fact.version } : refuse(t().refused.unknownFact(name));
  };
  const items: MemoryItemState[] = edits.map((edit) => {
    let item: MemoryItem;
    switch (edit.op) {
      case "add":
        item = { op: "add", text: textArg(edit, "text", MAX_FACT_CHARS, "memory.text") || refuse(t().refused.field("memory.text")), about: aboutOf(textArg(edit, "about", 40, "memory.about")) };
        break;
      case "merge": {
        const names = namesArg(edit, "names");
        if (names.length < 2) refuse(t().refused.field("memory.names"));
        item = { op: "merge", facts: names.map(ref), text: textArg(edit, "text", MAX_FACT_CHARS, "memory.text") || refuse(t().refused.field("memory.text")), about: aboutOf(textArg(edit, "about", 40, "memory.about")) };
        break;
      }
      case "forget":
        item = { op: "forget", fact: ref(edit.name), why: textArg(edit, "why", MAX_LINE, "memory.why") };
        break;
      case "instructions":
        item = { op: "instructions", text: textArg(edit, "text", 2_000, "memory.text") || refuse(t().refused.field("memory.text")) };
        break;
      default:
        return refuse(t().refused.field("memory.op"));
    }
    return { item, fingerprint: memoryItemFingerprint(item), status: "new" };
  });
  return { kind: "memory", items };
}

async function suggest(nodeId: string, args: Args): Promise<ToolResult> {
  const r = t().refused;
  try {
    const kind = args.kind as ToolKind;
    if (!KINDS.includes(kind)) return refused(r.kind(KINDS.join(", ")));
    const title = textArg(args, "title", MAX_TITLE) || refuse(r.title);
    const why = textArg(args, "why", MAX_WHY) || refuse(r.why);
    const evidence = namesArg(args, "evidence").slice(0, MAX_EVIDENCE).map((line) => (line.length > MAX_LINE ? `${line.slice(0, MAX_LINE - 1)}…` : line));
    const projectId = await projectOfNode(nodeId).catch(() => null);
    if (!projectId) return refused(r.noProject);
    try {
      await loadSuggestions(projectId);
    } catch {
      return refused(r.unread);
    }
    const draft =
      kind === "preset"
        ? await presetDraft(projectId, nodeId, args)
        : kind === "fleet_type"
          ? await fleetTypeDraft(projectId, args)
          : kind === "skill"
            ? await skillDraft(projectId, args)
            : kind === "plugin"
              ? pluginDraft(args)
              : await memoryDraft(nodeId, args);
    const by = nodeNameOf(nodesStore.getState().nodes[nodeId]);
    const outcome = await fileSuggestion(projectId, { kind: KIND_OF[kind], title, why, evidence, draft, source: "agent", ...(by ? { by } : {}), agentId: nodeId, fingerprint: draftFingerprint(draft) });
    if ("filed" in outcome) return said(kind === "preset" ? t().filedPreset(title) : t().filed(title));
    switch (outcome.refused) {
      case "tooMany":
        return refused(r.tooMany(MAX_WAITING));
      case "accepted":
        return refused(r.accepted);
      case "dismissed":
        return refused(r.dismissed);
      default:
        return refused(r.waiting);
    }
  } catch (error) {
    if (error instanceof Refusal) return refused(error.message);
    return refused(error instanceof Error ? error.message : String(error));
  }
}

/** One call of these tools, by name; null when `name` is none of them. */
export function suggestTool(nodeId: string, name: string, args: Args): Promise<ToolResult> | null {
  return name === "suggest" ? suggest(nodeId, args) : null;
}
