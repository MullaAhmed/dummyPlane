import { nodesStore, sessionOf, updateSession } from "@/store/nodes";
import type { TerminalPayload } from "./types";

/** What a start went without, as Rust says it (`library::hold`): a terminal's launch, or a chat's kit. */
export interface WentWithout {
  /** Each thing by its kind and its name; none when it has everything, or lacks only what is not the person's to approve. */
  line?: string | null;
  /** One of them may refuse a call. */
  refuses?: boolean;
  /** The app could not read its own approvals. */
  fault?: boolean;
  /** git did not say which subfolders have skills: said with or without a line. */
  unsearched?: boolean;
}

const FIELDS = ["wentWithout", "withoutRefuses", "withoutFault", "skillsUnsearched"] as const;

/** The fields a terminal keeps of it, set and cleared together. */
export function withoutFields({ line, refuses, fault, unsearched }: WentWithout): Pick<TerminalPayload, (typeof FIELDS)[number]> {
  return { skillsUnsearched: unsearched ? true : undefined, wentWithout: line || undefined, withoutRefuses: line && refuses ? true : undefined, withoutFault: line && fault ? true : undefined };
}

/** Keeps what the latest start of `nodeId` went without, when it is not what the node has already. */
export function keepWentWithout(nodeId: string, said: WentWithout) {
  const has = sessionOf(nodesStore.getState().nodes[nodeId]);
  const now = withoutFields(said);
  if (FIELDS.some((field) => has?.[field] !== now[field])) updateSession(nodeId, now);
}
