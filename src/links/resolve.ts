/**
 * Whose thread an upstream link names (`./t3Link.ts`): dummyPlane's own engine, the person's own upstream app on this PC, or an upstream
 * environment dummyPlane cannot reach. One environment id per engine home: ours is asked of our engine
 * (`server.getConfig`), the person's own upstream app's is read from its one file (`environment-id`, nothing else of it).
 */
import type { EngineConnection } from "@/engine/connection";
import { t3HomeEnvironmentId } from "@/ipc/links";
import { knowOwnEnvironment } from "./showChat";
import { environmentIdOf, type T3ThreadRef } from "./t3Link";

export type LinkOwner = "engine" | "t3-home" | "unknown";

const known = new WeakMap<EngineConnection, Promise<string | null>>();

/** Our engine's environment id, once per connection; null when it does not say. */
export function engineEnvironmentId(connection: EngineConnection): Promise<string | null> {
  let id = known.get(connection);
  if (!id) {
    id = connection
      .call<{ environment?: { environmentId?: unknown } }>("server.getConfig", {})
      .then((config) => {
        const ours = typeof config?.environment?.environmentId === "string" ? environmentIdOf(config.environment.environmentId) : null;
        if (ours) knowOwnEnvironment(ours);
        return ours;
      })
      .catch(() => null);
    known.set(connection, id);
  }
  return id;
}

/** The person's own upstream app's environment id, if it is installed here; read at each ask, as it is one small file. */
export const homeEnvironmentId = (): Promise<string | null> =>
  t3HomeEnvironmentId()
    .then((id) => (id ? environmentIdOf(id) : null))
    .catch(() => null);

/** Whose thread `ref` is. `connection` is our engine's, when it is reached; without it, our own links read as unknown. */
export async function ownerOf(ref: T3ThreadRef, connection: EngineConnection | null): Promise<LinkOwner> {
  const [ours, home] = await Promise.all([connection ? engineEnvironmentId(connection) : Promise.resolve(null), homeEnvironmentId()]);
  if (ours && ours === ref.environmentId) return "engine";
  if (home && home === ref.environmentId) return "t3-home";
  return "unknown";
}
