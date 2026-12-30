import { formatDuration } from "@/lib/format";
import { cn } from "@/lib/utils";
import { useNow } from "@/lib/useNow";
import { Hint } from "@/shell/buttons";
import type { TerminalReportStatus } from "@/nodes/types";
import type { AgentActivity } from "@/store/agentActivity";
import type { TerminalStatus } from "@/store/terminalStatus";
import { pillActivity, pillOf, wordInk, type Pill, type PillTone } from "./pill";
import { DOT_OF_TONE, StatusDot } from "./StatusDot";
import { useMessages } from "@/i18n";
import { nodesMessages } from "@/nodes/messages";

/** A status dot and its quiet word: the one look of every status of a node (a header's, a minimized card's, a subagent's). */
export const STATUS_TEXT = "flex shrink-0 items-center gap-2 dp-chrome-text text-dp-text-2 tabular-nums";

/**
 * Where an agent stands: its status dot and a quiet word (a wait and a failure in their colour, `wordInk`),
 * no pill around them. The tooltip tells how long it has been so.
 * `labelClassName` lets a narrow header take the word back to the screen
 * readers and the tooltip, the dot alone staying. `report` is the agent's last
 * report: once it rests it reads Done, Blocked or Failed (pillOf). `shell`: a plain console, Working while it
 * runs a command and Ready once quiet, never Waiting (pillActivity). `asleep`: a finished agent whose process dummyPlane stopped to free its
 * memory: it still reads its report, its tooltip says why it is stopped. `word`: a word that stands in the place of what
 * the process and its activity say (a Fleet's open mission, `FleetStatusPill`). `dot` false: the word alone, where a row
 * leads with the dot (the Agents dropdown's rows, `AgentRow`).
 */
export function StatusPill(props: {
  status: TerminalStatus;
  activity?: AgentActivity;
  indigo?: boolean;
  report?: TerminalReportStatus;
  labelClassName?: string;
  shell?: boolean;
  asleep?: boolean;
  word?: { label: string; tone: PillTone };
  dot?: boolean;
}) {
  const { status, activity, indigo, report, labelClassName, shell, asleep = false, word, dot = true } = props;
  const now = useNow(15_000);
  const t = useMessages(nodesMessages).pill;
  const running = status.state === "running";
  const pill: Pill = word ?? pillOf(status, pillActivity(status, activity, shell), indigo, report, asleep);
  const title = word
    ? labelClassName
      ? word.label
      : undefined
    : asleep && !running && !(status.state === "stopped" && status.unreached)
      ? t.asleep(pill.label)
      : status.state === "error"
        ? status.message
        : running && activity
          ? t.since(pill.label, formatDuration(now - activity.since))
          : labelClassName
            ? pill.label
            : undefined;
  const drawn = (
    <span data-report={pill.report} className={STATUS_TEXT}>
      {dot && <StatusDot state={DOT_OF_TONE[pill.tone]} />}
      <span className={cn(wordInk(pill.tone), labelClassName)}>{pill.label}</span>
    </span>
  );
  return title ? <Hint label={title}>{drawn}</Hint> : drawn;
}
