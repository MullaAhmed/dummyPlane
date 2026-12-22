import { useEffect, useId, useMemo, useState } from "react";
import { Bot, CalendarClock, ChevronRight, File, KeyRound, ListChecks, PenLine, Plug, PlugZap, ScrollText, Server, ShieldOff, SlidersHorizontal, SquareSlash, Variable, Workflow, Zap, type LucideIcon } from "lucide-react";
import { EmptyState } from "@/components/EmptyState";
import { Button } from "@/components/ui/button";
import { approvalText } from "@/engine/approvalText";
import { useMessages } from "@/i18n";
import { cn } from "@/lib/utils";
import { setupOrigin } from "../ipc";
import { setupMessages } from "../setupMessages";
import type { SetupWaiting, SetupWaits, SetupWhat } from "../types";
import { TextList, useTexts, Warned } from "./Texts";

/** What a list shows, by version: for `useSeen`. */
export const versionsOf = (waits: readonly SetupWaits[]): string[] => waits.map((one) => `${one.id}\n${one.fingerprint}`);

/** Whether the person can approve it: it can be compared, and what it runs was shown whole. */
export const canApprove = (one: SetupWaits): boolean => one.fingerprint !== null && !(one.shown !== null && approvalText(one.shown).cut);

/** The kinds of what waits, what can do the most harm first: code and hooks run, a mode and rights let agents go further. */
const ORDER: readonly SetupWhat[] = ["code", "hook", "mode", "permission", "setting", "variable", "schedule", "rule", "plugin", "server", "file", "skill", "command", "subagent", "workflow", "outputStyle"];

const ICONS: Record<SetupWhat, LucideIcon> = {
  code: PlugZap,
  hook: Zap,
  mode: ShieldOff,
  permission: KeyRound,
  setting: SlidersHorizontal,
  variable: Variable,
  schedule: CalendarClock,
  rule: ListChecks,
  plugin: Plug,
  server: Server,
  file: File,
  skill: ScrollText,
  command: SquareSlash,
  subagent: Bot,
  workflow: Workflow,
  outputStyle: PenLine,
};

/** Where a kind stands in ORDER: one this list does not know yet comes last, never left out. */
const rank = (what: SetupWhat) => (ORDER.includes(what) ? ORDER.indexOf(what) : ORDER.length);

/** Of one tier, its things by kind in ORDER, each kind in the order Rust listed it. */
const byKind = (list: readonly SetupWaits[]) =>
  [...new Set(list.map((one) => one.what))].sort((a, b) => rank(a) - rank(b)).map((what) => ({ what, list: list.filter((one) => one.what === what) }));

const iconOf = (what: SetupWhat): LucideIcon => ICONS[what] ?? File;

/** What runs programs or gives rights first, then the texts agents follow; each by kind. */
const tiersOf = ({ waits }: SetupWaiting) =>
  [
    { title: setupMessages.runs, kinds: byKind(waits.filter((one) => one.runs)) },
    { title: setupMessages.texts, kinds: byKind(waits.filter((one) => !one.runs)) },
  ].filter(({ kinds }) => kinds.length > 0);

/**
 * Over the list, out of its scroll: how much waits, by kind, what runs first, then where it came from. Said whole in a
 * line or two, so a person knows what they are reading before they read it.
 */
export function WaitsSummary({ projectId, folder, waiting }: { projectId: string; folder?: string; waiting: SetupWaiting }) {
  const t = useMessages(setupMessages);
  // One count per kind, the tiers taken together (a skill can run, and another not): what runs first, strong.
  const kinds = byKind(waiting.waits)
    .map(({ what, list }) => ({ what, count: list.length, runs: list.some((one) => one.runs) }))
    .sort((a, b) => Number(b.runs) - Number(a.runs));
  if (kinds.length === 0) return null;
  return (
    <div data-waits-summary="" className="flex min-w-0 flex-col gap-1">
      <ul aria-label={t.summary} className="flex flex-wrap gap-x-3.5 gap-y-1 text-(length:--text-ui) leading-5">
        {kinds.map(({ what, count, runs }) => {
          const Icon = iconOf(what);
          return (
            <li key={what} data-waits-count={what} className={cn("inline-flex items-center gap-1.5", runs ? "text-dp-text" : "text-dp-text-2")}>
              <Icon aria-hidden className="size-3.5 shrink-0 text-dp-text-2" />
              {t.kind(what, count)}
            </li>
          );
        })}
      </ul>
      <Origin projectId={projectId} folder={folder} waits={waiting.waits} />
    </div>
  );
}

/**
 * What waits for the person in one folder: what runs programs first, by kind, each command whole, then the texts agents
 * follow. The question at a start and the Library's "Waiting for you" both draw this, under a `WaitsSummary`.
 */
export function WaitsList({ projectId, folder, waiting }: { projectId: string; folder?: string; waiting: SetupWaiting }) {
  const t = useMessages(setupMessages);
  // New or changed is said on each line once something changed: when all is new, the title says it once.
  const tagged = waiting.waits.some((one) => one.change === "changed");
  return (
    <div className="flex min-w-0 flex-col gap-6">
      {waiting.fault && <Warned>{t.fault}</Warned>}
      {tiersOf(waiting).map(({ title, kinds }) => (
        <section key={title} aria-label={title} className="flex min-w-0 flex-col gap-4">
          <h4 className="dp-label -mb-1">{title}</h4>
          {kinds.map(({ what, list }) => (
            <Kind key={what} projectId={projectId} folder={folder} what={what} list={list} tagged={tagged} />
          ))}
        </section>
      ))}
      {waiting.unanswered && <p className="text-xs leading-4 text-dp-text-2">{t.subfoldersNotSearched}</p>}
    </div>
  );
}

/**
 * The things of one kind under its name and count, with the file they share when they share one. One alone is one line:
 * its kind, then its name.
 */
function Kind({ projectId, folder, what, list, tagged }: { projectId: string; folder?: string; what: SetupWhat; list: readonly SetupWaits[]; tagged: boolean }) {
  const t = useMessages(setupMessages);
  const Icon = iconOf(what);
  const heading = useId();
  const single = list.length === 1;
  const shared = !single && list.every((one) => one.path === list[0].path);
  return (
    <div role="group" aria-labelledby={heading} data-waits-kind={what} className="flex min-w-0 flex-col gap-2">
      {!single && (
        <div className="flex min-w-0 items-center gap-2">
          <Icon aria-hidden className="size-4 shrink-0 text-dp-text-2" />
          <h5 id={heading} className="min-w-0 text-(length:--text-ui) leading-5 font-medium text-dp-text">
            {t.group(what, list.length)}
            <span className="ml-1.5 font-mono text-xs font-normal text-dp-text-3 tabular-nums">{list.length}</span>
          </h5>
          {shared && (
            <span className="ml-auto min-w-0 truncate font-mono text-xs text-dp-text-2" title={list[0].path}>
              {list[0].path}
            </span>
          )}
        </div>
      )}
      <ul className={cn("flex min-w-0 flex-col gap-2.5", !single && "pl-6")}>
        {list.map((one) => (
          <Waits key={one.id} projectId={projectId} folder={folder} one={one} tagged={tagged} pathShown={!shared && one.path !== one.name} lead={single ? { Icon, heading, kind: t.group(what, 1) } : undefined} />
        ))}
      </ul>
    </div>
  );
}

/**
 * One thing that waits: what it is, what it runs in full, why it cannot be compared, and its changes when asked for.
 * `lead`: it is alone of its kind, whose icon and name begin its line.
 */
function Waits({ projectId, folder, one, tagged, pathShown, lead }: { projectId: string; folder?: string; one: SetupWaits; tagged: boolean; pathShown: boolean; lead?: { Icon: LucideIcon; heading: string; kind: string } }) {
  const t = useMessages(setupMessages);
  const [open, setOpen] = useState(false);
  const opened = useId();
  // Read before anyone opens them: what cannot be shown is said on the line, where the yes is given.
  const { texts, problem } = useTexts(projectId, folder, one.id, one.fingerprint);
  const unseen = texts?.filter((text) => text.now === null).map(({ path }) => path) ?? [];
  // What a screen would not draw is named in its place: a yes is for what was read.
  const shown = useMemo(() => (one.shown === null ? null : approvalText(one.shown)), [one.shown]);
  // A rule that is its own name (a permission) is read once, as what it allows.
  const inline = shown !== null && one.what !== "mode" && shown.text === one.name && !shown.text.includes("\n");
  const said = t.note(one);
  return (
    <li data-waits={one.id} className="flex min-w-0 flex-col gap-1.5">
      <div className="flex min-w-0 items-start gap-2">
        {lead && <lead.Icon aria-hidden className="mt-0.5 size-4 shrink-0 text-dp-text-2" />}
        <div className="min-w-0 flex-1 text-(length:--text-ui) leading-5 break-words text-dp-text">
          {lead && (
            <>
              <h5 id={lead.heading} className="inline font-medium">
                {lead.kind}
              </h5>
              <span aria-hidden className="mx-1.5 text-dp-text-3">
                ·
              </span>
            </>
          )}
          {inline ? <code className={cn(CODE, "rounded-sm px-1 py-0.5")}>{shown.text}</code> : <span>{t.named(one)}</span>}
          {tagged && <span className="ml-2 inline-block rounded-sm bg-dp-hover px-1.5 align-[1px] text-xs leading-4 text-dp-text-2">{t.tag(one.change)}</span>}
          {/* Whole on the next line when it does not fit beside the name; cut only when longer than the row. */}
          {pathShown && <span className="ml-2 inline-block max-w-full font-mono text-xs break-all text-dp-text-2">{one.path}</span>}
        </div>
        {one.held === null && (
          <Button type="button" size="xs" variant="ghost" aria-expanded={open} aria-controls={open ? opened : undefined} aria-label={`${t.show(one.change)}: ${one.name}`} data-show-changes="" onClick={() => setOpen(!open)} className="-my-0.5 shrink-0 text-dp-text-2">
            {open ? t.hide(one.change) : t.show(one.change)}
            <ChevronRight aria-hidden className={cn("transition-transform duration-(--dp-dur-fast) ease-(--dp-ease-out)", open && "rotate-90")} />
          </Button>
        )}
      </div>
      <div className={cn("flex min-w-0 flex-col gap-1.5 empty:hidden", lead && "pl-6")}>
        {said && <Warned>{said}</Warned>}
        {shown && !inline && (
          <code tabIndex={0} className={cn(CODE, "block max-h-40 overflow-y-auto rounded-md px-2.5 py-1.5 focus-visible:ring-2 focus-visible:ring-dp-accent/70")}>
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
          <div id={opened} className="py-1">
            {problem ?? (texts ? <TextList texts={texts} /> : <EmptyState grace>{t.reading}</EmptyState>)}
          </div>
        )}
      </div>
    </li>
  );
}

/** What runs, as the program reads it: on a quiet ground of its own, no frame, every character selectable. */
const CODE = "bg-dp-field font-mono text-xs leading-5 break-words whitespace-pre-wrap text-dp-text outline-none select-text";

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
  // Its line is kept while git answers: the list under it does not move once the person reads it.
  return (
    <div className="min-h-4">
      {said && (
        <p data-origin="" className="text-xs leading-4 break-words text-dp-text-2">
          {said}
        </p>
      )}
    </div>
  );
}
