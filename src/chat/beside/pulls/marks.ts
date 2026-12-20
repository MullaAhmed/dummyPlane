import {
  Ban,
  CircleAlert,
  CircleCheck,
  CircleDashed,
  CircleSlash,
  CircleX,
  Clock,
  GitMerge,
  GitPullRequest,
  GitPullRequestClosed,
  GitPullRequestDraft,
  Minus,
  type LucideIcon,
} from "lucide-react";
import type { ChatPull } from "@/engine/code/pulls";
import type { PullRequestCheck } from "@/engine/ported/pullRequestChecks";

export interface Mark {
  Icon: LucideIcon;
  className: string;
}

/** A pull request's state as a shape and a colour, always beside its word. */
export const STATE_MARKS: Record<NonNullable<ChatPull["state"]> | "unread", Mark> = {
  open: { Icon: GitPullRequest, className: "text-dp-ok" },
  draft: { Icon: GitPullRequestDraft, className: "text-dp-text-3" },
  merged: { Icon: GitMerge, className: "text-dp-accent-ink" },
  closed: { Icon: GitPullRequestClosed, className: "text-dp-danger" },
  unread: { Icon: CircleDashed, className: "text-dp-text-3" },
};

/** The same for a check. In this order in the list: what went wrong first. */
export const CHECK_MARKS: Record<PullRequestCheck["status"], Mark> = {
  failure: { Icon: CircleX, className: "text-dp-danger" },
  cancelled: { Icon: Ban, className: "text-dp-danger" },
  "action-required": { Icon: CircleAlert, className: "text-dp-wait" },
  pending: { Icon: Clock, className: "text-dp-wait" },
  success: { Icon: CircleCheck, className: "text-dp-ok" },
  neutral: { Icon: Minus, className: "text-dp-text-3" },
  skipped: { Icon: CircleSlash, className: "text-dp-text-3" },
};

const ORDER = Object.keys(CHECK_MARKS);

/** Failing first; a check that stands for unlisted ones last. */
export const ordered = (checks: readonly PullRequestCheck[]) =>
  [...checks].sort((a, b) => Number(a.placeholder ?? false) - Number(b.placeholder ?? false) || ORDER.indexOf(a.status) - ORDER.indexOf(b.status));
