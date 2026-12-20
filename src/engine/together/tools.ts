/*
 * Parts copied from T3 Code v0.1.16, apps/web/src/components/settings/mcpServerForm.logic.ts and
 * packages/client-runtime/src/providerSkills.ts, changed for dummyPlane.
 * Copyright (c) 2026 T3 Tools Inc. MIT License: see src/engine/ported/LICENSE.
 */
/**
 * A chat's tool servers and skills: what the engine says of them, and the two things that change them, the engine's own
 * settings and a chat's switches. dummyPlane's own server is never switched off or removed.
 */
import type { EngineConnection } from "../connection";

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

export function draftOf(_name: string, _config?: ServerConfig): ServerDraft {
  throw new Error("draftOf is not written yet");
}

export function configOf(_draft: ServerDraft, _previous?: ServerConfig): ServerConfig {
  throw new Error("configOf is not written yet");
}

export function draftProblem(_draft: ServerDraft, _taken: ReadonlySet<string>): DraftProblem | undefined {
  throw new Error("draftProblem is not written yet");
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

/** `config`: what `server.getConfig` answered. The folder's own catalog once the engine has read it, else the machine's. */
export function skillsOf(_config: unknown, _instanceId: string, _cwd: string | null): { skills: Skill[]; commands: Command[] } {
  throw new Error("skillsOf is not written yet");
}

/** The switches of one chat: a name set false is off for it. */
export interface ToolSwitches {
  mcpServers?: Record<string, boolean>;
  skills?: Record<string, boolean>;
}

export function readToolServers(_connection: EngineConnection | null): Promise<Record<string, ServerConfig>> {
  throw new Error("readToolServers is not written yet");
}

/** Adds, changes or, with null, removes a server of the engine's own settings. */
export function saveToolServer(_connection: EngineConnection | null, _name: string, _config: ServerConfig | null): Promise<void> {
  throw new Error("saveToolServer is not written yet");
}

/** Replaces the chat's switches; its next turn starts with them. */
export function setChatTools(_threadId: string, _switches: ToolSwitches): Promise<void> {
  throw new Error("setChatTools is not written yet");
}
