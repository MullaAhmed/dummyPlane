import { useEffect, useId, useMemo, useState } from "react";
import { ChevronRight } from "lucide-react";
import { EmptyState } from "@/components/EmptyState";
import { Button } from "@/components/ui/button";
import { approvalText } from "@/engine/approvalText";
import { useMessages } from "@/i18n";
import { cn } from "@/lib/utils";
import { setupOrigin } from "../ipc";
import { setupMessages } from "../setupMessages";
import type { SetupWaiting, SetupWaits } from "../types";
import { TextList, useTexts, Warned } from "./Texts";

/** What a list shows, by version: for `useSeen`. */
export const versionsOf = (waits: readonly SetupWaits[]): string[] => waits.map((one) => `${one.id}\n${one.fingerprint}`);

/** Whether the person can approve it: it can be compared, and what it runs was shown whole. */
export const canApprove = (one: SetupWaits): boolean => one.fingerprint !== null && !(one.shown !== null && approvalText(one.shown).cut);

const groupsOf = ({ waits }: SetupWaiting) => [
  { title: setupMessages.runs, list: waits.filter((one) => one.runs) },
  { title: setupMessages.texts, list: waits.filter((one) => !one.runs) },
];

/**
 * What waits for the person in one folder: what runs programs first, each command whole, then the texts agents follow,
 * then where it came from. The question at a start and the Library's "Waiting for you" both draw this.
 */
export function WaitsList({ projectId, folder, waiting }: { projectId: string; folder?: string; waiting: SetupWaiting }) {
  const t = useMessages(setupMessages);
  const { waits } = waiting;
  const groups = groupsOf(waiting).filter(({ list }) => list.length > 0);
  return (
    <div className="flex min-w-0 flex-col gap-4">
      {waiting.fault && <Warned>{t.fault}</Warned>}
      {groups.map(({ title, list }) => (
        <section key={title} aria-label={title}>
          <h4 className="dp-label mb-1.5">{title}</h4>
          <ul className="flex flex-col divide-y divide-dp-line rounded-lg border border-dp-line">
            {list.map((one) => (
              <Waits key={one.id} projectId={projectId} folder={folder} one={one} />
            ))}
          </ul>
        </section>
      ))}
      {waits.length > 0 && <Origin projectId={projectId} folder={folder} waits={waits} />}
      {waiting.unanswered && <p className="text-xs leading-4 text-dp-text-2">{t.subfoldersNotSearched}</p>}
    </div>
  );
}

/** One thing that waits: what it is, what it runs in full, why it cannot be compared, and its changes when asked for. */
function Waits({ projectId, folder, one }: { projectId: string; folder?: string; one: SetupWaits }) {
  const t = useMessages(setupMessages);
  const [open, setOpen] = useState(false);
  const opened = useId();
  // Read before anyone opens them: what cannot be shown is said on the line, where the yes is given.
  const { texts, problem } = useTexts(projectId, folder, one.id, one.fingerprint);
  const unseen = texts?.filter((text) => text.now === null).map(({ path }) => path) ?? [];
  // What a screen would not draw is named in its place: a yes is for what was read.
  const shown = useMemo(() => (one.shown === null ? null : approvalText(one.shown)), [one.shown]);
  return (
    <li data-waits={one.id} className="flex min-w-0 flex-col gap-2 px-3 py-2.5">
      <div className="flex min-w-0 items-start gap-2">
        <div className="min-w-0 flex-1">
          <p className="text-(length:--text-ui) leading-5 break-words text-dp-text">{t.line(one)}</p>
          <p className="font-mono text-xs break-all text-dp-text-2">{one.path}</p>
        </div>
        {one.held === null && (
          <Button type="button" size="xs" variant="ghost" aria-expanded={open} aria-controls={open ? opened : undefined} aria-label={`${t.show(one.change)}: ${one.name}`} data-show-changes="" onClick={() => setOpen(!open)} className="shrink-0 text-dp-text-2">
            {open ? t.hide(one.change) : t.show(one.change)}
            <ChevronRight aria-hidden className={cn(open && "rotate-90")} />
          </Button>
        )}
      </div>
      {shown && (
        <code tabIndex={0} className="block max-h-40 overflow-y-auto rounded-md border border-dp-line bg-dp-field px-2.5 py-2 font-mono text-xs leading-5 break-words whitespace-pre-wrap text-dp-text outline-none select-text focus-visible:ring-2 focus-visible:ring-dp-accent/70">
          {shown.text}
        </code>
      )}
      {shown && shown.hidden.length > 0 && <Warned>{t.hidden(shown.hidden)}</Warned>}
      {shown?.cut && <Warned>{t.tooLong}</Warned>}
      {/* The count is known at once, the names once the texts are read. */}
      {unseen.length > 0 ? <Warned>{t.unseen(unseen)}</Warned> : one.held === null && !!one.unshown && <Warned>{t.unshown(one.unshown)}</Warned>}
      {one.held && <Warned>{t.held(one.held)}</Warned>}
      {one.declined && <p className="text-xs leading-4 text-dp-text-2">{t.declined}</p>}
      {open && (
        <div id={opened}>{problem ?? (texts ? <TextList texts={texts} /> : <EmptyState grace>{t.reading}</EmptyState>)}</div>
      )}
    </li>
  );
}

/** The commit that brought it, asked for once the list is there: git can be slower than the list. */
function Origin({ projectId, folder, waits }: { projectId: string; folder?: string; waits: readonly SetupWaits[] }) {
  const [said, setSaid] = useState("");
  const paths = JSON.stringify([...new Set(waits.flatMap((one) => (one.files.length > 0 ? one.files.map(({ path }) => path) : [one.path])))]);
  useEffect(() => {
    let alive = true;
    setSaid("");
    setupOrigin(projectId, folder, JSON.parse(paths) as string[]).then(
      (origin) => alive && setSaid(setupMessages.origin(origin)),
      // Where it came from is a help to read it, never a reason not to.
      (error: unknown) => console.warn("the setup's origin was not read", error),
    );
    return () => {
      alive = false;
    };
  }, [projectId, folder, paths]);
  if (!said) return null;
  return (
    <p data-origin="" className="text-xs leading-4 break-words text-dp-text-2">
      {said}
    </p>
  );
}
