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
 * `engine-missing: <path looked at>` or `engine-failed: <detail>`.
 */
export const engineStart = () => call<EngineInfo>("engine_start");

/** From now on, a call of dummyPlane's tools from the engine's thread `threadId` acts as the node `nodeId`. */
export const engineBindChat = (nodeId: string, threadId: string) => call<void>("engine_bind_chat", { nodeId, threadId });

/** The node no longer answers for its thread: closed, its calls are refused. */
export const engineUnbindChat = (nodeId: string) => call<void>("engine_unbind_chat", { nodeId });
