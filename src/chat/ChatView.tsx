import type { ReactNode, RefObject } from "react";
import { SquareDashedMousePointer } from "lucide-react";
import { AGENTS } from "@/agents/catalog";
import { Button } from "@/components/ui/button";
import { useMessages } from "@/i18n";
import type { Worktree } from "@/ipc/git";
import type { AgentId } from "@/ipc/pty";
import { cn } from "@/lib/utils";
import type { Step } from "@/nodes/steps";
import { StatusDot, type DotState } from "@/nodes/terminal/StatusDot";
import { WorktreeFact } from "@/nodes/terminal/WorktreeFact";
import { ChatBody } from "./ChatBody";
import { StepMark } from "./ChatFeed";
import { chatMessages } from "./messages";
import type { ChatActions, ChatShown } from "./shown";

/** What stands beside the conversation: what the agent said of its work, with the tools every agent has. */
export interface ChatDetails {
  steps: readonly Step[];
  card?: { title: string; column: string; board: string };
  report?: { word: string; summary: string };
}

interface Props {
  agent: AgentId;
  /** What the chat is about, as the list names it; its agent's name alone before its first message. */
  title?: string;
  state: { dot: DotState; label: string };
  folder?: string;
  /** The worktree it works in: named in the folder's place when it is not the project's own. */
  worktree?: Worktree | null;
  shown: ChatShown;
  actions: ChatActions;
  details: ChatDetails;
  onShowOnCanvas: () => void;
  fieldRef?: RefObject<HTMLTextAreaElement | null>;
  /** The buttons of the head, before "Show on canvas" and after it. */
  tools?: ReactNode;
  menu?: ReactNode;
  /** What stands beside the conversation, in the details' place (`./beside`): over it where there is no room for both. */
  beside?: ReactNode;
  /** What stands under both, over the whole width. */
  under?: ReactNode;
}

/**
 * The same chat, full size: the canvas's card and this are two views of one agent. The head says who and where it
 * stands, the conversation keeps a readable column, and the details stand beside it where there is room for both.
 */
export function ChatView({ agent, title, state, folder, worktree, shown, actions, details, onShowOnCanvas, fieldRef, tools, menu, beside, under }: Props) {
  const t = useMessages(chatMessages).view;
  const { Icon } = AGENTS[agent];
  const any = details.steps.length > 0 || details.card !== undefined || details.report !== undefined;
  return (
    <section data-chat-view="" aria-label={shown.name} className="dp-glass-strong @container/view flex h-full min-h-0 min-w-0 flex-col overflow-hidden rounded-xl">
      <header className="flex h-12 shrink-0 items-center gap-2.5 border-b border-dp-line pr-2 pl-4">
        <Icon aria-hidden className="size-4 shrink-0" />
        <h2 className="min-w-0 truncate text-sm font-medium text-dp-text">{title || shown.name}</h2>
        <span className="flex shrink-0 items-center gap-1.5 text-xs text-dp-text-2">
          <StatusDot state={state.dot} />
          {title ? `${shown.name} · ${state.label}` : state.label}
        </span>
        {worktree?.linked ? (
          <WorktreeFact worktree={worktree} className="hidden min-w-0 truncate text-xs text-dp-text-2 @2xl/view:block" />
        ) : (
          folder && (
            <span title={folder} className="hidden min-w-0 truncate font-mono text-xs text-dp-text-3 @2xl/view:block">
              {folder}
            </span>
          )
        )}
        <span className="ml-auto flex shrink-0 items-center gap-1">
          {tools}
          <Button type="button" size="sm" variant="outline" onClick={onShowOnCanvas}>
            <SquareDashedMousePointer aria-hidden />
            {t.showOnCanvas}
          </Button>
          {menu}
        </span>
      </header>
      <div className="flex min-h-0 flex-1">
        {/* Never unmounted for what stands beside it: what is being written, and the place read, stay. */}
        <div data-chat-column="" className={cn("flex min-h-0 min-w-0 flex-1", beside && "hidden @3xl/view:flex @3xl/view:flex-none @3xl/view:basis-[42%]")}>
          <ChatBody shown={shown} actions={actions} fieldRef={fieldRef} roomy={!beside} />
        </div>
        {beside ?? (any && <Details details={details} />)}
      </div>
      {under}
    </section>
  );
}

function Details({ details }: { details: ChatDetails }) {
  const t = useMessages(chatMessages).view;
  return (
    <aside aria-label={t.details} className="hidden w-72 shrink-0 flex-col divide-y divide-dp-line overflow-y-auto border-l border-dp-line @4xl/view:flex">
      {details.steps.length > 0 && (
        <Part title={t.steps}>
          <ol className="flex flex-col">
            {details.steps.map((step, i) => (
              <li key={i} className={cn("flex min-h-7 min-w-0 items-center gap-2 text-(length:--text-ui)", step.state === "en_cours" ? "text-dp-text" : "text-dp-text-2")}>
                <StepMark state={step.state} />
                <span className="min-w-0 break-words">{step.title}</span>
                <span className="sr-only">{t.stepStates[step.state]}</span>
              </li>
            ))}
          </ol>
        </Part>
      )}
      {details.card && (
        <Part title={t.card}>
          <p className="text-(length:--text-ui) leading-5 break-words text-dp-text">{details.card.title}</p>
          <p className="mt-0.5 text-xs text-dp-text-2">
            {[details.card.board, details.card.column].filter(Boolean).join(" · ")}
          </p>
        </Part>
      )}
      {details.report && (
        <Part title={t.report}>
          <p className="text-(length:--text-ui) leading-5 break-words text-dp-text">{details.report.summary}</p>
          <p className="mt-0.5 text-xs text-dp-text-2">{details.report.word}</p>
        </Part>
      )}
    </aside>
  );
}

const Part = ({ title, children }: { title: string; children: ReactNode }) => (
  <section className="px-4 py-3">
    <h3 className="dp-label mb-1">{title}</h3>
    {children}
  </section>
);
