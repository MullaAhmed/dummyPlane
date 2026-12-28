import { call } from "./invoke";
import type { AgentId } from "./pty";

/** The ways of talking the person's model proxy knows. */
export type Speaks = "anthropic" | "openai" | "both";

/** What the page is told of the proxy (Rust `commands::model_proxy`): that a key is set, never the key. */
export interface ModelProxy {
  on: boolean;
  /** "" when none is set. */
  url: string;
  speaks: Speaks;
  keySet: boolean;
  /** Whether this PC keeps a key for it: Windows alone, for now. */
  supported: boolean;
  /** Why agents do not start, while it is on and cannot be used. */
  fault: string | null;
  /** The tools it does not serve, and why: they do not start while it is on. */
  notServed: { agent: AgentId; why: string }[];
}

/** How a way of talking went, in the test. */
export type Went = "works" | "refused" | "notThere" | "moved" | "notApi" | "trouble" | "unreachable";
export interface Tried {
  speaks: Exclude<Speaks, "both">;
  went: Went;
  status: number | null;
}

export const modelProxyState = () => call<ModelProxy>("model_proxy_state");
/** `key` null: the one kept, for the same address only. */
export const modelProxySave = (url: string, key: string | null, speaks: Speaks) => call<ModelProxy>("model_proxy_save", { url, key, speaks });
export const modelProxyTurn = (on: boolean) => call<ModelProxy>("model_proxy_turn", { on });
export const modelProxyForget = () => call<ModelProxy>("model_proxy_forget");
export const modelProxyTest = () => call<Tried[]>("model_proxy_test");
/** The models by level were changed: what the engine writes itself (a chat's title) takes the light level's. */
export const modelProxyLevels = () => call<void>("model_proxy_levels");

/** Whether a tool is signed in, for those it can be told of without starting them. */
export const toolsSignedIn = () => call<{ agent: AgentId; signed_in: boolean }[]>("tools_signed_in");
