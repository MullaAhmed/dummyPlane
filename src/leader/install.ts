/**
 * The window's side of the browsers that look at the whole app: hears what their pages ask, by the bridge in Rust, and tells
 * them the documents (`./docs`). Does nothing while no page is there.
 */
import { invoke, listen } from "@/host";
import { BRIDGE_TOLD, type BridgeSay, type BridgeTold } from "@/host/wire";
import { createLeader } from "./docs";

export async function installLeader(): Promise<() => void> {
  // In the order they were said: each goes once the one before it was taken by Rust.
  let last: Promise<unknown> = Promise.resolve();
  const say = (page: number, body: BridgeSay["body"]) => {
    last = last.then(() => invoke("app_bridge_say", { page, body })).catch((error: unknown) => console.warn("a browser was not told", error));
  };
  const leader = createLeader({ say });
  const unlisten = await listen<BridgeTold>(BRIDGE_TOLD, ({ payload }) => {
    if (payload.kind === "left") leader.left(payload.page);
    else if (payload.kind === "doc") void leader.heard(payload.page, payload.body).catch((error: unknown) => console.warn("a browser's question was not answered", error));
  });
  const deaf = leader.listen();
  return () => {
    unlisten();
    deaf();
  };
}
