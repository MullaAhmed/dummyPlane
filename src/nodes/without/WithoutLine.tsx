import { useRef } from "react";
import { FileQuestionMark, PackageMinus, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useMessages } from "@/i18n";
import { useNativeKeyDown } from "@/lib/useNativeKeyDown";
import { cn } from "@/lib/utils";
import { HeaderButton } from "../terminal/NodeHeader";
import type { TerminalPayload } from "../types";
import { withoutMessages } from "./messages";
import { showWhatWaits } from "./waitingAsked";

/** What an agent works without, or what nobody could look at before it started. */
export interface Without {
  /** Where it works: what waits there is what the press shows. */
  folder: string;
  /** The names, one line of them; empty when nothing was left out. */
  line: string;
  /** One of them may refuse a call. */
  refuses: boolean;
  /** The app could not read its own approvals: the person did nothing, or forgot nothing. */
  fault: boolean;
  /** git did not say which subfolders have skills: one nobody was asked about may be in use. */
  unsearched: boolean;
}

/** What `payload`'s latest start, or its chat's latest turn, went without; undefined when it had everything, and all of it was looked at. */
export const withoutOf = ({ cwd, wentWithout, withoutRefuses, withoutFault, skillsUnsearched }: Pick<TerminalPayload, "cwd" | "wentWithout" | "withoutRefuses" | "withoutFault" | "skillsUnsearched">): Without | undefined =>
  wentWithout || skillsUnsearched
    ? { folder: cwd, line: wentWithout ?? "", refuses: withoutRefuses === true, fault: withoutFault === true, unsearched: skillsUnsearched === true }
    : undefined;

/** What is said of it: what happened, then the names and why. */
function useWords({ line, refuses, fault, unsearched }: Without) {
  const t = useMessages(withoutMessages);
  if (!line) return { lead: t.lead.unsearched, detail: t.detail.unsearched };
  const detail = fault ? t.detail.fault(line) : refuses ? t.detail.refuses(line) : t.detail.waits(line);
  return { lead: refuses ? t.lead.refuses : fault ? t.lead.fault : t.lead.waits, detail: unsearched ? `${detail}. ${t.also}` : detail };
}

/**
 * One line, for as long as it is true: the agent works, without something of its project. Quiet, unless what it lacks is
 * a check: that is a warning. Told to the person, as the agent was told. The press shows what waits, in the Library.
 */
export function WithoutLine({ without, className }: { without: Without; className?: string }) {
  const t = useMessages(withoutMessages);
  const { lead, detail } = useWords(without);
  const { folder, line, refuses, fault, unsearched } = without;
  const Icon = refuses ? TriangleAlert : line ? PackageMinus : FileQuestionMark;
  return (
    <div role="status" data-without={refuses ? "refuses" : fault ? "fault" : line ? "waits" : "unsearched"} className={cn("flex min-w-0 items-start gap-1.5 text-xs leading-5 text-dp-text-2", className)}>
      <Icon aria-hidden className={cn("mt-[3px] size-3.5 shrink-0", refuses && "text-dp-wait")} />
      <p title={line ? `${lead}: ${detail}` : detail} className={cn("min-w-0 flex-1 break-words", refuses || fault || unsearched ? "line-clamp-3" : "line-clamp-2")}>
        <span className={cn(refuses && "font-medium text-dp-text")}>{lead}:</span> {detail}
      </p>
      <Button type="button" size="xs" variant="ghost" data-see-waiting="" className="h-5 shrink-0" onClick={() => showWhatWaits(folder)}>
        {fault || !line ? t.openLibrary : t.look}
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
    <HeaderButton label={`${lead}: ${detail}`} data-without-mark="" onClick={() => showWhatWaits(without.folder)} className="text-dp-wait hover:text-dp-wait">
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
