/*
 * Parts copied from upstream v0.1.16, apps/web/src/components/settings/mcpServerForm.logic.ts and
 * packages/client-runtime/src/providerSkills.ts, changed for dummyPlane.
 * Copyright (c) 2026 T3 Tools Inc. MIT License: see src/engine/ported/LICENSE.
 */
/**
 * A chat's tool servers and skills: what the engine says of them, and the two things that change them, the engine's own
 * settings and a chat's switches. dummyPlane's own server is never switched off or removed.
 */
import type { EngineConnection } from "../connection";
import { threadCommand } from "../threadCommand";

/** dummyPlane's own tool server, by its name in the engine's settings and a chat's switches. */
const OWN = "dummyplane";

export interface Variable {
  name: string;
  value: string;
  sensitive: boolean;
  /** The engine holds its value and does not send it; sent back empty with this, it is kept. */
  valueRedacted?: boolean;
  storedAs?: { server: string; variable: string };
}

export type Transport =
  | { type: "stdio"; command: string; args: readonly string[]; env: readonly Variable[] }
  | { type: "http"; url: string; headers: readonly Variable[]; oauth?: unknown };

export interface ServerConfig {
  enabled: boolean;
  transport: Transport;
}

export interface VariableDraft {
  name: string;
  value: string;
  sensitive: boolean;
  /** The name the engine saved its secret value under. */
  savedAs?: string;
}

export interface ServerDraft {
  name: string;
  kind: "stdio" | "http";
  command: string;
  /** One argument a line, so an argument can hold spaces. */
  args: string;
  savedArgs?: readonly string[];
  url: string;
  variables: VariableDraft[];
}

export type DraftProblem =
  | { field: "name"; reason: "invalid" | "taken" }
  | { field: "command" | "url"; reason: "missing" | "invalid" }
  | { field: "variable"; at: number; reason: "name" | "duplicate" | "value" };

export function draftOf(name: string, config?: ServerConfig): ServerDraft {
  const transport = config?.transport;
  const variables = !transport ? [] : transport.type === "stdio" ? transport.env : transport.headers;
  return {
    name,
    kind: transport?.type ?? "stdio",
    command: transport?.type === "stdio" ? transport.command : "",
    args: transport?.type === "stdio" ? transport.args.join("\n") : "",
    ...(transport?.type === "stdio" ? { savedArgs: transport.args } : {}),
    url: transport?.type === "http" ? transport.url : "",
    variables: variables.map((one) => ({ name: one.name, value: one.value, sensitive: one.sensitive, ...(one.valueRedacted ? { savedAs: one.name } : {}) })),
  };
}

function variableOf(server: string, draft: VariableDraft): Variable {
  const name = draft.name.trim();
  const { savedAs, value, sensitive } = draft;
  if (savedAs === undefined || value !== "") return { name, value, sensitive };
  // Renamed: the engine is told where its secret is saved, and the save moves it.
  return { name, value: "", sensitive: true, valueRedacted: true, ...(savedAs === name ? {} : { storedAs: { server, variable: savedAs } }) };
}

/** The config to save. `previous`, the server being edited, keeps its on/off switch and its sign-in client. */
export function configOf(draft: ServerDraft, previous?: ServerConfig): ServerConfig {
  const variables = draft.variables.map((one) => variableOf(draft.name.trim(), one));
  const oauth = previous?.transport.type === "http" ? previous.transport.oauth : undefined;
  // A line holds no empty argument nor a line break: untouched ones stay as saved.
  const args = draft.savedArgs && draft.args === draft.savedArgs.join("\n") ? draft.savedArgs : draft.args.split("\n").filter((arg) => arg.trim() !== "");
  return {
    enabled: previous?.enabled ?? true,
    transport: draft.kind === "stdio" ? { type: "stdio", command: draft.command.trim(), args, env: variables } : { type: "http", url: draft.url.trim(), headers: variables, ...(oauth ? { oauth } : {}) },
  };
}

const SERVER_NAME = /^[a-z][a-z0-9_-]{0,47}$/;
/** The engine's own names. */
const RESERVED = new Set(["t3-code", "t3-code-direct"]);
const VARIABLE_NAME = /^[^\s=:]+$/;
// The engine expands `${NAME}`, `${NAME:-default}` and `${env:NAME}` when a session starts.
const REFERENCE = /\$\{(?:env:)?[A-Za-z_][A-Za-z0-9_]*(?::-[^}]*)?\}/g;

/** An http(s) URL once expanded; a leading reference can supply the scheme. */
function isHttpUrl(url: string) {
  if (url.search(REFERENCE) === 0) return true;
  // A port needs digits, but a numeric last host label is read as a bad IPv4.
  const filled = url.replace(REFERENCE, (_, offset: number) => (/:\d*$/.test(url.slice(0, offset)) ? "0" : "x"));
  return URL.canParse(filled) && /^https?:$/.test(new URL(filled).protocol);
}

/** The first thing stopping a save, if any. `taken` holds the other servers' names. */
export function draftProblem(draft: ServerDraft, taken: ReadonlySet<string>): DraftProblem | undefined {
  const name = draft.name.trim();
  if (!SERVER_NAME.test(name) || RESERVED.has(name)) return { field: "name", reason: "invalid" };
  if (name === OWN || taken.has(name)) return { field: "name", reason: "taken" };
  if (draft.kind === "stdio" && !draft.command.trim()) return { field: "command", reason: "missing" };
  if (draft.kind === "http" && !draft.url.trim()) return { field: "url", reason: "missing" };
  if (draft.kind === "http" && !isHttpUrl(draft.url.trim())) return { field: "url", reason: "invalid" };
  const seen = new Set<string>();
  for (const [at, variable] of draft.variables.entries()) {
    const key = draft.kind === "http" ? variable.name.trim().toLowerCase() : variable.name.trim();
    if (!VARIABLE_NAME.test(key)) return { field: "variable", at, reason: "name" };
    if (seen.has(key)) return { field: "variable", at, reason: "duplicate" };
    seen.add(key);
    if (variable.value === "" && variable.sensitive && variable.savedAs === undefined) return { field: "variable", at, reason: "value" };
  }
  return undefined;
}

export interface Skill {
  name: string;
  path: string;
  description?: string;
  enabled: boolean;
  userInvocable?: boolean;
}

export interface Command {
  name: string;
  description?: string;
}

interface Catalog {
  skills?: Skill[];
  slashCommands?: Command[];
}

type Provider = Catalog & {
  instanceId: string;
  workspaceSnapshots?: (Catalog & { cwd: string; slashCommandsPending?: boolean; modelsPending?: boolean })[];
};

/** `config`: what `server.getConfig` answered. The folder's own catalog once the engine has read it, else the machine's. */
export function skillsOf(config: unknown, instanceId: string, cwd: string | null): { skills: Skill[]; commands: Command[] } {
  const provider = (config as { providers?: Provider[] } | null)?.providers?.find((one) => one.instanceId === instanceId);
  const folder = provider?.workspaceSnapshots?.find((one) => one.cwd === cwd && !one.slashCommandsPending && !one.modelsPending);
  const catalog: Catalog | undefined = folder ?? provider;
  const seen = new Set<string>();
  const named = (name: string) => name.trim().toLowerCase();
  // The first of a name that the person may start: one switched off does not hide one that is on.
  const skills = (catalog?.skills ?? []).filter((skill) => {
    if (!skill.enabled || skill.userInvocable === false || seen.has(named(skill.name))) return false;
    seen.add(named(skill.name));
    return true;
  });
  return { skills, commands: (catalog?.slashCommands ?? []).filter((command) => !seen.has(named(command.name))) };
}

/** The switches of one chat: a name set false is off for it. */
export interface ToolSwitches {
  mcpServers?: Record<string, boolean>;
  skills?: Record<string, boolean>;
}

const reach = (connection: EngineConnection | null): EngineConnection => {
  if (!connection) throw new Error("The engine is out of reach");
  return connection;
};

/** The servers of the engine's own settings, secrets left out by the engine. */
export async function readToolServers(connection: EngineConnection | null): Promise<Record<string, ServerConfig>> {
  const settings = await reach(connection).call<{ mcpServers?: Record<string, ServerConfig> }>("server.getSettings", {});
  return settings.mcpServers ?? {};
}

/** Adds, changes or, with null, removes a server of the engine's own settings. */
export async function saveToolServer(connection: EngineConnection | null, name: string, config: ServerConfig | null): Promise<void> {
  if (name === OWN) throw new Error("dummyPlane's own server stays");
  await reach(connection).call("server.updateSettings", { patch: { mcpServers: { [name]: config } } });
}

/** Replaces the chat's switches; its next turn starts with them. */
export async function setChatTools(threadId: string, switches: ToolSwitches): Promise<void> {
  const servers = Object.fromEntries(Object.entries(switches.mcpServers ?? {}).filter(([name]) => name !== OWN));
  await threadCommand(threadId, { type: "thread.tool-overrides.set", toolOverrides: { ...switches, ...(switches.mcpServers ? { mcpServers: servers } : {}) } });
}
