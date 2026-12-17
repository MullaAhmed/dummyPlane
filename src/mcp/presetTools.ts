import { AGENTS } from "@/agents/catalog";
import { PRESET_GUIDE_TOPICS, presetGuide, type PresetGuideTopic } from "@/agentPresets/guide";
import { projectOfNode } from "@/agentPresets/launch";
import { toldProposed } from "@/agentPresets/proposalNews";
import { propose, proposalsOf, MAX_PROPOSALS, type ProposalInput } from "@/agentPresets/proposals";
import { presetNamed } from "@/agentPresets/repo";
import { agentPresetsStore, PresetError } from "@/agentPresets/store";
import { MAX_DESCRIPTION, PRESET_AGENTS, presetPurpose, type AgentPreset, type AgentPresetPatch, type CarriedMcpServer } from "@/agentPresets/types";
import { messages } from "@/i18n";
import { ANY_EFFORT_LEVELS, type EffortLevel } from "@/mission/router";
import type { Permission } from "@/ipc/pty";
import { nodeNameOf, nodesStore } from "@/store/nodes";
import { refused, said, type ToolResult } from "./agentTools";
import { MAX_ANSWER_CHARS } from "./compact";
import { presetMessages } from "./presetMessages";

/**
 * An agent's tools on its repo's agent presets (docs/design/agent-presets.md): list_presets reads them; create_preset and
 * update_preset PROPOSE, never write (`@/agentPresets/proposals`): only the user writes a preset, since its permission
 * wins over its parent's and a carried MCP server is a command run at launch. preset_guide answers dummyPlane's two
 * guides (`@/agentPresets/guide`), shipped as the output guide is: a SKILL.md bundled with the app, nothing installed.
 * An ordinary agent's only: a Fleet plans with presets and a Manager opens none.
 */

const t = () => messages(presetMessages);

export const PRESET_TOOLS: ReadonlySet<string> = new Set(["list_presets", "create_preset", "update_preset", "preset_guide"]);

const PERMISSIONS: readonly Permission[] = ["ask", "edits", "work"];
export const MAX_REASON = 1_000;
export const MAX_INSTRUCTIONS = 20_000;
export const MAX_SOURCES = 10;
/** The first line of a preset's instructions, in the list: the whole of them when one is named. */
const FIRST_LINE = 100;

/** The fields create_preset and update_preset share, as their schemas list them. */
function fieldProperties() {
  const d = t().tools;
  const names = (description: string) => ({ type: "array", items: { type: "string" }, description });
  return {
    description: { type: "string", maxLength: MAX_DESCRIPTION, description: d.description },
    agent: { type: "string", enum: [...PRESET_AGENTS], description: d.agent },
    // Plain strings, as every other tool's schema: "" clears (null is taken too, but never asked for in a schema).
    model: { type: "string", description: d.model },
    effort: { type: "string", enum: [...ANY_EFFORT_LEVELS, ""], description: d.effort },
    permission: { type: "string", enum: [...PERMISSIONS, ""], description: d.permission },
    skills: names(d.skills),
    plugins: names(d.plugins),
    mcp_servers: names(d.mcpServers),
    subagents: names(d.subagents),
    carried_mcp_servers: {
      type: "array",
      description: d.carried,
      items: {
        type: "object",
        properties: { name: { type: "string" }, command: { type: "string" }, args: { type: "array", items: { type: "string" } }, env: { type: "object" } },
        required: ["name", "command"],
      },
    },
    instructions: { type: "string", maxLength: MAX_INSTRUCTIONS, description: d.instructions },
    sources: { type: "array", items: { type: "string" }, maxItems: MAX_SOURCES, description: d.sources },
  };
}

/** Their specs: an ordinary agent's list carries them (`./router.ts`). */
export function presetTools() {
  const d = t().tools;
  return [
    { name: "list_presets", description: d.listPresets, inputSchema: { type: "object", properties: { preset: { type: "string", description: d.listPreset } }, required: [] as string[] } },
    {
      name: "create_preset",
      description: d.createPreset,
      inputSchema: {
        type: "object",
        properties: { name: { type: "string", description: d.name }, reason: { type: "string", maxLength: MAX_REASON, description: d.reason }, ...fieldProperties() },
        required: ["name", "reason"],
      },
    },
    {
      name: "update_preset",
      description: d.updatePreset,
      inputSchema: {
        type: "object",
        properties: { preset: { type: "string", description: d.preset }, reason: { type: "string", maxLength: MAX_REASON, description: d.reason }, name: { type: "string", description: d.rename }, ...fieldProperties() },
        required: ["preset", "reason"],
      },
    },
    { name: "preset_guide", description: d.presetGuide, inputSchema: { type: "object", properties: { topic: { type: "string", enum: [...PRESET_GUIDE_TOPICS], description: d.guideTopic } }, required: [] as string[] } },
  ];
}

/** One of them, or null for a name that is not theirs. */
export function presetTool(nodeId: string, name: string, args: Record<string, unknown>): Promise<ToolResult> | ToolResult | null {
  switch (name) {
    case "list_presets":
      return listPresets(nodeId, args);
    case "create_preset":
      return proposePreset(nodeId, "create", args);
    case "update_preset":
      return proposePreset(nodeId, "update", args);
    case "preset_guide":
      return guide(args);
    default:
      return null;
  }
}

function guide(args: Record<string, unknown>): ToolResult {
  const topic = args.topic === undefined || args.topic === null || args.topic === "" ? "choose" : args.topic;
  if (!(PRESET_GUIDE_TOPICS as readonly unknown[]).includes(topic)) return refused(t().refused.unknownTopic(PRESET_GUIDE_TOPICS));
  return said(presetGuide(topic as PresetGuideTopic));
}

/** The caller's project, its presets loaded: or the refusal. */
async function repoOf(nodeId: string): Promise<{ projectId: string } | { refusal: ToolResult }> {
  const r = t().refused;
  const projectId = await projectOfNode(nodeId).catch(() => null);
  if (!projectId) return { refusal: refused(r.noProject) };
  await agentPresetsStore.getState().load(projectId);
  if (agentPresetsStore.getState().status[projectId] !== "ready") return { refusal: refused(r.unread) };
  return { projectId };
}

/** Text from the user or an agent on one line: a name or a model lands in an answer. */
const flat = (text: string) => text.replace(/[\u0000-\u001f\u007f-\u009f]+/g, " ").replace(/\s+/g, " ").trim();
const cut = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text);

/** A carried server as a command line, with the names of its env alone: their values may be secrets. */
function carriedLine(server: CarriedMcpServer): string {
  const keys = Object.keys(server.env);
  return `${flat(server.name)}: ${flat([server.command, ...server.args].join(" "))}${keys.length ? ` (${t().list.envKeys(keys.join(", "))})` : ""}`;
}

/** One preset in list_presets' answer: `whole`, its instructions whole. */
export function presetBlock(preset: AgentPreset, marks: { isDefault: boolean; isSubagentDefault: boolean }, whole: boolean): string {
  const l = t().list;
  const names = (list: readonly string[]) => (list.length ? list.join(", ") : l.nothing);
  const head = `- ${flat(preset.name)} (${AGENTS[preset.agent]?.label ?? preset.agent})${marks.isDefault ? l.defaultMark : ""}${marks.isSubagentDefault ? l.subagentMark : ""}`;
  const firstLine = flat(preset.instructions.split(/\r?\n/).find((line) => line.trim()) ?? "");
  const instructions = whole ? (preset.instructions.trim() ? `\n${preset.instructions.trim()}` : l.noInstructions) : firstLine ? cut(firstLine, FIRST_LINE) : l.noInstructions;
  const purpose = preset.description?.trim() ? flat(presetPurpose(preset)) : "";
  const lines = [
    head,
    ...(purpose ? [`  ${l.description}: ${purpose}`] : []),
    `  ${l.model}: ${preset.model ? flat(preset.model) : l.router}; ${l.effort}: ${preset.effort ?? l.cliEffort}; ${l.permission}: ${preset.permission ?? l.inherits}`,
    `  ${l.skills}: ${names(preset.skills)}`,
    `  ${l.plugins}: ${names(preset.plugins)}`,
    `  ${l.mcpServers}: ${names(preset.mcpServers)}`,
    `  ${l.subagents}: ${names(preset.subagents)}`,
    ...(preset.carriedMcpServers.length ? [`  ${l.carried}: ${preset.carriedMcpServers.map(carriedLine).join("; ")}`] : []),
    `  ${l.instructions}: ${instructions}`,
  ];
  return lines.join("\n");
}

async function listPresets(nodeId: string, args: Record<string, unknown>): Promise<ToolResult> {
  const l = t().list;
  const repo = await repoOf(nodeId);
  if ("refusal" in repo) return repo.refusal;
  const { projectId } = repo;
  const project = agentPresetsStore.getState().byProject[projectId];
  const presets = project?.presets ?? [];
  const marks = (p: AgentPreset) => ({ isDefault: p.id === project?.defaultId, isSubagentDefault: p.id === project?.subagentDefaultId });
  const wanted = typeof args.preset === "string" ? args.preset.trim() : "";
  if (wanted) {
    const preset = presetNamed(presets, wanted);
    if (!preset) return refused(t().refused.unknownPreset(wanted, presets.map((p) => p.name)));
    return said(cut(presetBlock(preset, marks(preset), true), MAX_ANSWER_CHARS));
  }
  const parts: string[] = [];
  if (presets.length === 0) parts.push(l.none);
  else {
    const nameOf = (id: string | null | undefined) => presets.find((p) => p.id === id)?.name ?? null;
    parts.push(l.marks(nameOf(project?.defaultId), nameOf(project?.subagentDefaultId)), l.count(presets.length));
    // Within the answer's room: what does not fit is counted, and read one by one.
    let used = parts.join("\n").length;
    for (let i = 0; i < presets.length; i++) {
      const block = presetBlock(presets[i], marks(presets[i]), false);
      if (used + block.length > MAX_ANSWER_CHARS - 400) {
        parts.push(l.more(presets.length - i));
        break;
      }
      parts.push(block);
      used += block.length + 1;
    }
  }
  const mine = proposalsOf(projectId).filter((p) => p.agentId === nodeId);
  if (mine.length) parts.push(l.yours(mine.length), ...mine.map((p) => (p.kind === "create" ? l.yourCreate(p.presetName) : l.yourUpdate(p.presetName))));
  return said(parts.join("\n"));
}

// ——— create_preset and update_preset: the arguments read into a change, then proposed ———

type Read<T> = { value: T } | { refusal: string } | undefined;

const given = (args: Record<string, unknown>, key: string) => Object.prototype.hasOwnProperty.call(args, key) && args[key] !== undefined;

function readNameList(args: Record<string, unknown>, key: string): Read<string[]> {
  if (!given(args, key)) return undefined;
  const raw = args[key];
  if (!Array.isArray(raw) || raw.some((v) => typeof v !== "string")) return { refusal: t().refused.notList(key) };
  return { value: [...new Set((raw as string[]).map((v) => v.trim()).filter(Boolean))] };
}

function readNullable<T extends string>(args: Record<string, unknown>, key: string, values: readonly T[]): Read<T | null> {
  if (!given(args, key)) return undefined;
  const raw = args[key];
  if (raw === null || raw === "") return { value: null };
  if (typeof raw === "string" && (values as readonly string[]).includes(raw.trim().toLowerCase())) return { value: raw.trim().toLowerCase() as T };
  return { refusal: t().refused.oneOf(key, values) };
}

function readCarried(args: Record<string, unknown>): Read<CarriedMcpServer[]> {
  if (!given(args, "carried_mcp_servers")) return undefined;
  const raw = args.carried_mcp_servers;
  if (!Array.isArray(raw)) return { refusal: t().refused.carried(0) };
  const servers: CarriedMcpServer[] = [];
  for (let i = 0; i < raw.length; i++) {
    const entry = raw[i] as Record<string, unknown> | null;
    const ok =
      typeof entry === "object" &&
      entry !== null &&
      typeof entry.name === "string" &&
      entry.name.trim() !== "" &&
      typeof entry.command === "string" &&
      entry.command.trim() !== "" &&
      (entry.args === undefined || (Array.isArray(entry.args) && entry.args.every((a) => typeof a === "string"))) &&
      (entry.env === undefined || (typeof entry.env === "object" && entry.env !== null && !Array.isArray(entry.env) && Object.values(entry.env).every((v) => typeof v === "string")));
    if (!ok) return { refusal: t().refused.carried(i) };
    servers.push({ name: (entry.name as string).trim(), command: (entry.command as string).trim(), args: (entry.args as string[] | undefined) ?? [], env: (entry.env as Record<string, string> | undefined) ?? {} });
  }
  return { value: servers };
}

function readSources(args: Record<string, unknown>): Read<string[]> {
  if (!given(args, "sources")) return { value: [] };
  const raw = args.sources;
  const ok = Array.isArray(raw) && raw.length <= MAX_SOURCES && raw.every((v) => typeof v === "string" && /^https?:\/\/\S+$/i.test(v.trim()));
  return ok ? { value: [...new Set((raw as string[]).map((v) => v.trim()))] } : { refusal: t().refused.sources(MAX_SOURCES) };
}

/** The fields a call gives, as a preset's patch; or what is wrong with them, said once. */
export function readChange(args: Record<string, unknown>): { change: AgentPresetPatch } | { refusal: string } {
  const r = t().refused;
  const change: AgentPresetPatch = {};
  if (given(args, "description")) {
    if (args.description !== null && typeof args.description !== "string") return { refusal: r.notText("description") };
    const text = typeof args.description === "string" ? args.description.replace(/\s+/g, " ").trim() : "";
    if (text.length > MAX_DESCRIPTION) return { refusal: r.tooLong("description", MAX_DESCRIPTION) };
    change.description = text;
  }
  if (given(args, "agent")) {
    const agent = typeof args.agent === "string" ? args.agent.trim().toLowerCase() : "";
    if (!(PRESET_AGENTS as readonly string[]).includes(agent)) return { refusal: r.agentOneOf(PRESET_AGENTS) };
    change.agent = agent as AgentPreset["agent"];
  }
  if (given(args, "model")) {
    if (args.model !== null && typeof args.model !== "string") return { refusal: r.notText("model") };
    change.model = typeof args.model === "string" && args.model.trim() ? args.model.trim() : null;
  }
  const effort = readNullable<EffortLevel>(args, "effort", ANY_EFFORT_LEVELS);
  if (effort && "refusal" in effort) return effort;
  if (effort) change.effort = effort.value;
  const permission = readNullable<Permission>(args, "permission", PERMISSIONS);
  if (permission && "refusal" in permission) return permission;
  if (permission) change.permission = permission.value;
  for (const [arg, field] of [
    ["skills", "skills"],
    ["plugins", "plugins"],
    ["mcp_servers", "mcpServers"],
    ["subagents", "subagents"],
  ] as const) {
    const list = readNameList(args, arg);
    if (list && "refusal" in list) return list;
    if (list) change[field] = list.value;
  }
  const carried = readCarried(args);
  if (carried && "refusal" in carried) return carried;
  if (carried) change.carriedMcpServers = carried.value;
  if (given(args, "instructions")) {
    if (args.instructions !== null && typeof args.instructions !== "string") return { refusal: r.notText("instructions") };
    const text = typeof args.instructions === "string" ? args.instructions : "";
    if (text.length > MAX_INSTRUCTIONS) return { refusal: r.tooLong("instructions", MAX_INSTRUCTIONS) };
    change.instructions = text;
  }
  return { change };
}

/** A required text argument, trimmed; or the refusal. */
function required(args: Record<string, unknown>, key: string, max?: number): { value: string } | { refusal: string } {
  const r = t().refused;
  if (given(args, key) && typeof args[key] !== "string") return { refusal: r.notText(key) };
  const value = typeof args[key] === "string" ? (args[key] as string).trim() : "";
  if (!value) return { refusal: r.blank(key) };
  if (max !== undefined && value.length > max) return { refusal: r.tooLong(key, max) };
  return { value };
}

const sameList = (a: readonly unknown[], b: readonly unknown[]) => JSON.stringify(a) === JSON.stringify(b);

/** Only what differs from the preset as it is: a field given at its current value changes nothing. */
function changedFrom(preset: AgentPreset, change: AgentPresetPatch): AgentPresetPatch {
  const out: AgentPresetPatch = {};
  for (const [key, value] of Object.entries(change) as [keyof AgentPresetPatch, unknown][]) {
    const now = preset[key];
    const same =
      Array.isArray(value) && Array.isArray(now)
        ? sameList(value, now)
        : key === "name"
          ? typeof value === "string" && value === preset.name
          : key === "description"
            ? (value || "") === (preset.description || "")
            : value === now;
    if (!same) (out as Record<string, unknown>)[key] = value;
  }
  return out;
}

/**
 * A carried server the call sends again without its env keeps the env the preset holds for it (same name): list_presets
 * never shows env values, so an agent resending a server to add another would otherwise save it with none.
 */
function keptEnv(preset: AgentPreset, args: Record<string, unknown>, change: AgentPresetPatch): AgentPresetPatch {
  if (!change.carriedMcpServers || !Array.isArray(args.carried_mcp_servers)) return change;
  const raw = args.carried_mcp_servers as Record<string, unknown>[];
  const carriedMcpServers = change.carriedMcpServers.map((server, i) => {
    if (raw[i]?.env !== undefined) return server;
    const held = preset.carriedMcpServers.find((s) => s.name.toLowerCase() === server.name.toLowerCase());
    return held ? { ...server, env: { ...held.env } } : server;
  });
  return { ...change, carriedMcpServers };
}

/** A refusal of the store, in the agent's words. */
export function presetRefusal(error: PresetError): string {
  const r = t().refused;
  switch (error.code) {
    case "nameTaken":
      return r.nameTaken(error.subject ?? "");
    case "blankName":
      return r.blankName;
    case "blankServer":
      return r.blankServer(error.subject ?? "");
    case "reservedServerName":
      return r.reservedServerName(error.subject ?? "");
    case "serverTwice":
      return r.serverTwice(error.subject ?? "");
    case "notFound":
      return r.notFound;
    case "notRead":
      return r.unread;
  }
}

async function proposePreset(nodeId: string, kind: "create" | "update", args: Record<string, unknown>): Promise<ToolResult> {
  const reason = required(args, "reason", MAX_REASON);
  if ("refusal" in reason) return refused(reason.refusal);
  const target = required(args, kind === "create" ? "name" : "preset");
  if ("refusal" in target) return refused(target.refusal);
  const sources = readSources(args)!;
  if ("refusal" in sources) return refused(sources.refusal);
  const read = readChange(args);
  if ("refusal" in read) return refused(read.refusal);
  const repo = await repoOf(nodeId);
  if ("refusal" in repo) return repo.refusal;
  const { projectId } = repo;
  const presets = agentPresetsStore.getState().list(projectId);

  let input: ProposalInput;
  const agentName = nodeNameOf(nodesStore.getState().nodes[nodeId]) || "An agent";
  if (kind === "create") {
    input = { projectId, agentId: nodeId, agentName, kind, presetName: target.value, change: { ...read.change, name: target.value }, reason: reason.value, sources: sources.value };
  } else {
    const preset = presetNamed(presets, target.value);
    if (!preset) return refused(t().refused.unknownPreset(target.value, presets.map((p) => p.name)));
    const rename = given(args, "name") ? required(args, "name") : undefined;
    if (rename && "refusal" in rename) return refused(rename.refusal);
    const change = changedFrom(preset, { ...keptEnv(preset, args, read.change), ...(rename ? { name: rename.value } : {}) });
    if (Object.keys(change).length === 0) return refused(t().refused.nothingChanges(preset.name));
    input = { projectId, agentId: nodeId, agentName, kind, presetId: preset.id, presetName: preset.name, change, reason: reason.value, sources: sources.value };
  }

  let result: ReturnType<typeof propose>;
  try {
    result = propose(input);
  } catch (error) {
    if (error instanceof PresetError) return refused(presetRefusal(error));
    throw error;
  }
  if ("tooMany" in result) return refused(t().refused.tooMany(MAX_PROPOSALS));
  toldProposed(result.proposal, result.replaced);
  const p = t().proposed;
  const name = result.proposal.kind === "create" ? result.proposal.presetName : (result.proposal.change.name ?? result.proposal.presetName);
  const first = kind === "create" ? p.create(result.proposal.presetName) : p.update(result.proposal.presetName);
  return said([first, ...(result.replaced ? [p.replaced] : []), p.next(name)].join(" "));
}
