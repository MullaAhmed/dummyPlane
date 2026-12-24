import type { ReactNode } from "react";
import { stateWords } from "@/agents/messages";
import { EmptyState } from "@/components/EmptyState";
import { useMessages } from "@/i18n";
import { cn } from "@/lib/utils";
import { terminalOf, useNodes } from "@/store/nodes";
import { StepMark } from "../ChatFeed";
import { chatMessages } from "../messages";
import { cardsAround, stepsAround, useAround } from "./around";
import { chatSideMessages } from "./messages";

/** The agent's work, as it says it: its steps in full, the board card it carries, its last report. */
export function StepsTab({ nodeId }: { nodeId: string }) {
  const t = useMessages(chatSideMessages).steps;
  const states = useMessages(chatMessages).view.stepStates;
  const words = useMessages(stateWords);
  const steps = useAround(stepsAround, nodeId);
  const [held] = useAround(cardsAround, nodeId);
  const board = useNodes((s) => (held ? s.nodes[held.boardId] : undefined));
  const report = useNodes((s) => terminalOf(s.nodes[nodeId])?.lastReport);
  const card = held && board?.kind === "kanban" ? board.payload.cards[held.cardId] : undefined;
  const column = card && board?.kind === "kanban" ? board.payload.columns.find((one) => one.cardIds.includes(card.id))?.title : undefined;
  return (
    <div className="flex min-h-0 flex-1 flex-col divide-y divide-dp-line overflow-y-auto">
      {steps.length === 0 ? (
        <EmptyState place="list">{t.none}</EmptyState>
      ) : (
        <ol className="flex flex-col gap-0.5 p-3">
          {steps.map((step, i) => (
            <li
              key={i}
              data-step-state={step.state}
              aria-current={step.state === "en_cours" ? "step" : undefined}
              className={cn("flex min-h-8 min-w-0 items-center gap-2 rounded-md px-2 text-(length:--text-ui)", step.state === "en_cours" ? "bg-dp-accent-soft font-medium text-dp-text" : step.state === "echec" ? "bg-dp-danger/15 text-dp-text" : "text-dp-text-2")}
            >
              <StepMark state={step.state} />
              <span className="min-w-0 flex-1 break-words">{step.title}</span>
              <span className={step.state === "echec" ? "shrink-0 text-xs" : "sr-only"}>{states[step.state]}</span>
            </li>
          ))}
        </ol>
      )}
      {card && (
        <Part title={t.card}>
          <p className="text-(length:--text-ui) leading-5 break-words text-dp-text">{card.title}</p>
          {column && <p className="mt-0.5 text-xs text-dp-text-2">{column}</p>}
        </Part>
      )}
      {report?.summary && (
        <Part title={`${t.report} · ${words[report.status]}`}>
          <p className="text-(length:--text-ui) leading-5 break-words whitespace-pre-line text-dp-text">{report.summary}</p>
        </Part>
      )}
    </div>
  );
}

const Part = ({ title, children }: { title: string; children: ReactNode }) => (
  <section className="px-5 py-3">
    <h3 className="dp-label mb-1">{title}</h3>
    {children}
  </section>
);
