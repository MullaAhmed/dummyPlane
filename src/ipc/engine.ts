import { Channel } from "@tauri-apps/api/core";
import type { Getting } from "@/engine/getting";
import { call } from "./invoke";

/**
 * The engine's running process (`engine_start`): where it listens, the token its socket asks for, the stdio bridge that
 * carries a chat's calls to dummyPlane's own tools, and the settings file that lets those tools run unasked.
 */
export interface EngineInfo {
  url: string;
  token: string;
  bridge: { command: string; args: string[]; env: { name: string; value: string }[] };
  allowSettingsPath: string;
}

/**
 * Starts the engine, or answers the running one's info: idempotent. Fails with a message starting with a code,
 * `engine-missing: <path looked at>`, `engine-absent: <MB to download>` (`engineGet` gets it) or `engine-failed: <detail>`.
 */
export const engineStart = () => call<EngineInfo>("engine_start");

/** Downloads the engine, checks it and puts it in place, once for each version. Fails with `engine-fetch: <why>`. */
export function engineGet(told: (progress: Getting) => void): Promise<void> {
  const channel = new Channel<Getting>();
  channel.onmessage = told;
  return call<void>("engine_get", { told: channel });
}

/**
 * From now on, a call of dummyPlane's tools from the engine's thread `threadId` acts as the node `nodeId`, and a delete
 * outside `folder`, the one it works in, is asked of the person, as in a terminal.
 */
export const engineBindChat = (nodeId: string, threadId: string, folder: string) => call<void>("engine_bind_chat", { nodeId, threadId, folder });

/** The node no longer answers for its thread: closed, its calls are refused. */
export const engineUnbindChat = (nodeId: string) => call<void>("engine_unbind_chat", { nodeId });
