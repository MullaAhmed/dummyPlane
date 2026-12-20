import { useRef } from "react";
import { PackageMinus, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useMessages } from "@/i18n";
import { useNativeKeyDown } from "@/lib/useNativeKeyDown";
import { cn } from "@/lib/utils";
import { HeaderButton } from "../terminal/NodeHeader";
import type { TerminalPayload } from "../types";
import { withoutMessages } from "./messages";
import { showWhatWaits } from "./waitingAsked";

/** What an agent works without. */
export interface Without {
  /** The names, one line of them. */
  line: string;
  /** One of them may refuse a call. */
  refuses: boolean;
  /** The app could not read its own approvals: the person did nothing, or forgot nothing. */
  fault: boolean;
}

/** What `payload`'s latest start, or its chat's latest turn, went without; undefined when it had everything. */
export const withoutOf = ({ wentWithout, withoutRefuses, withoutFault }: Pick<TerminalPayload, "wentWithout" | "withoutRefuses" | "withoutFault">): Without | undefined =>
  wentWithout ? { line: wentWithout, refuses: withoutRefuses === true, fault: withoutFault === true } : undefined;

/** What is said of it: what happened, then the names and why. */
function useWords({ line, refuses, fault }: Without) {
  const t = useMessages(withoutMessages);
  return {
    lead: refuses ? t.lead.refuses : fault ? t.lead.fault : t.lead.waits,
    detail: fault ? t.detail.fault(line) : refuses ? t.detail.refuses(line) : t.detail.waits(line),
  };
}

/**
 * One line, for as long as it is true: the agent works, without something of its project. Quiet, unless what it lacks is
 * a check: that is a warning. Told to the person, as the agent was told. The press shows what waits, in the Library.
 */
export function WithoutLine({ without, className }: { without: Without; className?: string }) {
  const t = useMessages(withoutMessages);
  const { lead, detail } = useWords(without);
  const { line, refuses, fault } = without;
  const Icon = refuses ? TriangleAlert : PackageMinus;
  return (
    <div role="status" data-without={refuses ? "refuses" : fault ? "fault" : "waits"} className={cn("flex min-w-0 items-start gap-1.5 text-xs leading-5 text-dp-text-2", className)}>
      <Icon aria-hidden className={cn("mt-[3px] size-3.5 shrink-0", refuses && "text-dp-wait")} />
      <p title={line} className={cn("min-w-0 flex-1 break-words", refuses || fault ? "line-clamp-3" : "line-clamp-1")}>
        <span className={cn(refuses && "font-medium text-dp-text")}>{lead}:</span> {detail}
      </p>
      <Button type="button" size="xs" variant="ghost" data-see-waiting="" className="h-5 shrink-0" onClick={showWhatWaits}>
        {fault ? t.lookFault : t.look}
      </Button>
    </div>
  );
}

/** The line under the body of a terminal or a Fleet, while its process runs: stopped, its next start may have everything. */
export function WithoutBand({ payload, running }: { payload: TerminalPayload | undefined; running: boolean }) {
  const without = payload && running ? withoutOf(payload) : undefined;
  return without ? <Band without={without} /> : null;
}

/** On a minimized card, which has no room for the line: a check that is off alone, the rest waits until it is opened. */
export function WithoutMark({ payload, running }: { payload: TerminalPayload; running: boolean }) {
  const without = running ? withoutOf(payload) : undefined;
  return without?.refuses ? <Mark without={without} /> : null;
}

function Mark({ without }: { without: Without }) {
  const { lead, detail } = useWords(without);
  return (
    <HeaderButton label={`${lead}: ${detail}`} data-without-mark="" onClick={showWhatWaits} className="text-dp-wait hover:text-dp-wait">
      <TriangleAlert />
    </HeaderButton>
  );
}

function Band({ without }: { without: Without }) {
  const root = useRef<HTMLDivElement>(null);
  // No key typed on its button reaches the canvas: Backspace would delete the node.
  useNativeKeyDown(root, () => undefined);
  return (
    // Its button takes a press whether or not the node is the active one (canvas/liveControls.ts).
    <div ref={root} data-node-chrome="" className="shrink-0 border-t border-dp-line bg-dp-terminal-head px-2.5 py-1">
      <WithoutLine without={without} />
    </div>
  );
}
