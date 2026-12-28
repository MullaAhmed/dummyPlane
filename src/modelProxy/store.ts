/**
 * The person's own model proxy, as Settings shows it (docs/design/one-setup.md). Rust holds the key and has agents go
 * through it: what is here is what the page was told.
 */
import { createStore, useStore } from "zustand";
import { forgetModels } from "@/agents/modelEfforts";
import type { AgentId } from "@/ipc/pty";
import { errorText } from "@/lib/format";
import { modelProxyForget, modelProxySave, modelProxyState, modelProxyTurn, toolsSignedIn, type ModelProxy, type Speaks } from "@/ipc/modelProxy";
import { loadProxyModels } from "./models";

interface State {
  /** Null until read. */
  proxy: ModelProxy | null;
  /** The tools whose sign-in can be told; the others are not in it. */
  signedIn: Partial<Record<AgentId, boolean>>;
}

export const modelProxyStore = createStore<State>()(() => ({ proxy: null, signedIn: {} }));
export const useModelProxy = <T,>(pick: (state: State) => T): T => useStore(modelProxyStore, pick);

const show = (proxy: ModelProxy) => modelProxyStore.setState({ proxy });

/** What the tools can be started on may be another list now. Not waited for: a proxy that does not answer takes its time. */
const changed = (proxy: ModelProxy) => {
  show(proxy);
  readProxyModels();
};
export const readProxyModels = () => {
  forgetModels();
  void loadProxyModels();
};

export const refreshModelProxy = () => modelProxyState().then(show);
/** At boot: which tools a level may send work to depends on it (`@/agents/spawn`). Unread, Rust still refuses the others. */
export const loadModelProxy = () => refreshModelProxy().catch((error: unknown) => console.warn("the model proxy was not read", errorText(error)));
export const saveModelProxy = (url: string, key: string | null, speaks: Speaks) => modelProxySave(url, key, speaks).then(changed);
export const turnModelProxy = (on: boolean) => modelProxyTurn(on).then(changed);
export const forgetModelProxy = () => modelProxyForget().then(changed);

export async function refreshSignedIn() {
  const told = await toolsSignedIn();
  modelProxyStore.setState({ signedIn: Object.fromEntries(told.map(({ agent, signed_in }) => [agent, signed_in])) });
}

/** While the proxy is on: whether it serves `agent`. Null while it is off, or for a tool that calls no model of its own through it. */
export function servesTool(proxy: ModelProxy | null, agent: AgentId): boolean | null {
  if (!proxy?.on || agent === "ollama") return null;
  return !proxy.notServed.some((one) => one.agent === agent);
}
