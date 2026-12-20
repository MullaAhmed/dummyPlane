import { nodesStore, sessionOf, updateSession } from "@/store/nodes";
import type { TerminalPayload } from "./types";

/** What a start went without, as Rust says it (`library::hold`): a terminal's launch, or a chat's kit. */
export interface WentWithout {
  /** Each thing by its kind and its name; none when it has everything. */
  line?: string | null;
  /** One of them may refuse a call. */
  refuses?: boolean;
  /** The app could not read its own approvals. */
  fault?: boolean;
}

/** The three fields a terminal keeps of it, set and cleared together. */
export function withoutFields({ line, refuses, fault }: WentWithout): Pick<TerminalPayload, "wentWithout" | "withoutRefuses" | "withoutFault"> {
  return { wentWithout: line || undefined, withoutRefuses: line && refuses ? true : undefined, withoutFault: line && fault ? true : undefined };
}

/** Keeps what the latest start of `nodeId` went without, when it is not what the node has already. */
export function keepWentWithout(nodeId: string, said: WentWithout) {
  const has = sessionOf(nodesStore.getState().nodes[nodeId]);
  const now = withoutFields(said);
  if (has?.wentWithout !== now.wentWithout || has?.withoutRefuses !== now.withoutRefuses || has?.withoutFault !== now.withoutFault) updateSession(nodeId, now);
}
