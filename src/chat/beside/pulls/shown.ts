import type { ChatPull } from "@/engine/code/pulls";
import type { PullRequestCheck } from "@/engine/ported/pullRequestChecks";

export interface PickedPull {
  url: string;
  number: number;
  /** As the chat's list has them until the pull request itself was read. */
  title: string | null;
  state: ChatPull["state"];
  branch: ChatPull["branch"];
  /** Null while they are not read; `line` then says what the chat's list knows. */
  checks: readonly PullRequestCheck[] | null;
  line: ChatPull["checks"];
  /** How many workflows wait for someone to let them run. */
  approvals: number;
  problem?: { message: string; reason?: string };
}

export interface PullsShown {
  /** `unknown`: not connected and nothing held about this chat, so not "none". */
  state: "unknown" | "none" | "ready";
  /** Stacks together, bottom first. */
  list: readonly ChatPull[];
  picked: PickedPull | null;
}

export interface PullsActions {
  pick: (url: string) => void;
  retry: () => void;
  /** Only a web address opens. */
  open: (url: string) => void;
}
