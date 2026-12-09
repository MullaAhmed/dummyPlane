import type { TerminalPayload } from "@/nodes/types";

/**
 * Whether a terminal's agent takes its conversation up again by choice (Resume the session, New session, Latest in the
 * folder): Claude's own `--resume`, today. The one place that says it: each CLI that learns to resume is added here.
 */
export const resumes = (payload: TerminalPayload): boolean => payload.agent === "claude";
