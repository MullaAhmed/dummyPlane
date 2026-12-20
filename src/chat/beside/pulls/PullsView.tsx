import { ExternalLink } from "lucide-react";
import { EmptyState } from "@/components/EmptyState";
import { InlineProblem } from "@/components/InlineProblem";
import { Button } from "@/components/ui/button";
import type { ChatPull } from "@/engine/code/pulls";
import { checksSummary } from "@/engine/code/pulls";
import type { PullRequestCheck } from "@/engine/ported/pullRequestChecks";
import { useMessages } from "@/i18n";
import { cn } from "@/lib/utils";
import { IconButton } from "@/shell/buttons";
import { PaneHead } from "../ChatBeside";
import { hostName } from "./links";
import { CHECK_MARKS, ordered, STATE_MARKS, type Mark } from "./marks";
import { pullsMessages } from "./messages";
import type { PickedPull, PullsActions, PullsShown } from "./shown";

/** A chat's pull requests, read only: which there are, and the one picked with its checks. */
export function PullsView({ shown, actions }: { shown: PullsShown; actions: PullsActions }) {
  const t = useMessages(pullsMessages);
  const { list, picked } = shown;
  return (
    <>
      <PaneHead id="pulls" aside={list.length > 1 ? t.count(list.length) : undefined} />
      {shown.state === "unknown" ? (
        <EmptyState>{t.notConnected}</EmptyState>
      ) : !picked ? (
        <EmptyState>
          <span data-no-pulls="" className="grid max-w-72 gap-1">
            <span className="text-(length:--text-ui) font-medium text-dp-text">{t.none}</span>
            <span>{t.noneNext}</span>
          </span>
        </EmptyState>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col">
          {list.length > 1 && <List list={list} picked={picked.url} onPick={actions.pick} />}
          <Detail pull={picked} actions={actions} />
        </div>
      )}
    </>
  );
}

function Shape({ mark: { Icon, className } }: { mark: Mark }) {
  return <Icon aria-hidden className={cn("size-4 shrink-0", className)} />;
}

function List({ list, picked, onPick }: { list: readonly ChatPull[]; picked: string; onPick: (url: string) => void }) {
  const t = useMessages(pullsMessages);
  return (
    <ul aria-label={t.list} className="max-h-[40%] shrink-0 overflow-y-auto border-b border-dp-line p-1">
      {list.map((pull) => (
        <li key={pull.url}>
          {pull.stack && <p className="px-2 pt-1.5 pb-0.5 text-xs text-dp-text-3">{t.stack(pull.stack.size)}</p>}
          <button
            type="button"
            data-pull={pull.ref.number}
            data-depth={pull.depth}
            aria-current={pull.url === picked ? "true" : undefined}
            onClick={() => onPick(pull.url)}
            // Each layer of a stack steps in from the one it stands on.
            style={{ paddingLeft: `${0.5 + Math.min(pull.depth, 6)}rem` }}
            className={cn(
              "flex min-h-8 w-full items-center gap-2 rounded-lg pr-2 text-left text-(length:--text-ui) outline-none hover:bg-dp-hover focus-visible:ring-2 focus-visible:ring-dp-accent/70",
              pull.url === picked && "bg-dp-hover text-dp-text",
            )}
          >
            <Shape mark={STATE_MARKS[pull.state ?? "unread"]} />
            <span className="shrink-0 font-mono text-xs text-dp-text-2 tabular-nums">{t.number(pull.ref.number)}</span>
            <span className="min-w-0 flex-1 truncate">{pull.title || t.untitled}</span>
            {pull.state && <span className="shrink-0 text-xs text-dp-text-2">{t.states[pull.state]}</span>}
          </button>
        </li>
      ))}
    </ul>
  );
}

function Detail({ pull, actions }: { pull: PickedPull; actions: PullsActions }) {
  const t = useMessages(pullsMessages);
  const mark = pull.state ?? "unread";
  const host = hostName(pull.url, t.github);
  return (
    <section data-pull-detail={pull.number} className="min-h-0 flex-1 overflow-y-auto">
      <div className="grid gap-2 border-b border-dp-line p-3">
        <h4 className="text-(length:--text-ui) leading-5 font-medium break-words text-dp-text">
          <span className="mr-1.5 font-mono text-dp-text-2 tabular-nums">{t.number(pull.number)}</span>
          {pull.title || t.untitled}
        </h4>
        <p className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-xs text-dp-text-2">
          <span data-pull-state="" className="flex items-center gap-1.5">
            <Shape mark={STATE_MARKS[mark]} />
            {t.states[mark]}
          </span>
          {pull.branch && <span className="min-w-0 font-mono break-all">{t.intoBranch(pull.branch.head, pull.branch.base)}</span>}
        </p>
        {host && (
          <Button type="button" variant="outline" size="sm" data-open-pull="" className="justify-self-start" onClick={() => actions.open(pull.url)}>
            <ExternalLink aria-hidden />
            {t.openOn(host)}
          </Button>
        )}
      </div>
      {pull.problem && (
        <InlineProblem
          place="band"
          title={pull.problem.reason === "not-connected" ? t.notConnected : t.failed}
          error={pull.problem.message || undefined}
          // Not connected, there is nothing to try: it is read by itself once back.
          action={pull.problem.reason === "not-connected" ? undefined : { label: t.retry, onClick: actions.retry }}
        />
      )}
      <Checks pull={pull} actions={actions} />
    </section>
  );
}

function Checks({ pull, actions }: { pull: PickedPull; actions: PullsActions }) {
  const t = useMessages(pullsMessages);
  const { checks } = pull;
  if (checks === null) {
    // Not read: what the chat's list knows of them, or that they are on their way.
    if (pull.line) return <Heading summary={t.lineChecks[pull.line]} />;
    return pull.problem ? null : <EmptyState grace>{t.reading}</EmptyState>;
  }
  const sum = checksSummary(checks);
  const parts = [
    sum.failing.length > 0 && t.failing(sum.failing.length),
    sum.pending.length > 0 && t.running(sum.pending.length),
    sum.needsApproval.length > 0 && t.needApproval(sum.needsApproval.length),
    sum.passed.length > 0 && t.passed(sum.passed.length),
  ].filter(Boolean);
  return (
    <>
      <Heading summary={parts.join(", ") || (checks.length === 0 ? t.noChecks : "")} />
      {/* Said only where it adds to the checks that say so themselves. */}
      {pull.approvals > sum.needsApproval.length && <p className="px-3 pb-2 text-xs text-dp-text-2">{t.workflows(pull.approvals)}</p>}
      <ul className="px-1 pb-2">
        {ordered(checks).map((check, i) => (
          <Check key={`${check.name}\n${i}`} check={check} onOpen={actions.open} />
        ))}
      </ul>
    </>
  );
}

function Heading({ summary }: { summary: string }) {
  const t = useMessages(pullsMessages);
  return (
    <p className="flex flex-wrap items-baseline gap-x-2 px-3 py-2">
      <span className="text-(length:--text-ui) font-medium text-dp-text">{t.checks}</span>
      <span data-checks-summary="" className="text-xs text-dp-text-2">
        {summary}
      </span>
    </p>
  );
}

function Check({ check, onOpen }: { check: PullRequestCheck; onOpen: (url: string) => void }) {
  const t = useMessages(pullsMessages);
  const { url } = check;
  return (
    <li data-check={check.status} className="flex min-h-8 items-center gap-2 pl-2 text-(length:--text-ui)">
      <Shape mark={CHECK_MARKS[check.status] ?? CHECK_MARKS.neutral} />
      <span className="min-w-0 flex-1 py-1 break-words text-dp-text">
        {check.name}
        {check.placeholder && check.description && <span className="block text-xs text-dp-text-2">{check.description}</span>}
      </span>
      <span className="shrink-0 text-xs text-dp-text-2">{check.placeholder ? t.notListed : t.words[check.status]}</span>
      {url && hostName(url, "") !== null ? (
        <IconButton label={t.openCheck(check.name)} onClick={() => onOpen(url)}>
          <ExternalLink />
        </IconButton>
      ) : (
        <span aria-hidden className="size-7 shrink-0" />
      )}
    </li>
  );
}
