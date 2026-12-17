import { defineComponent } from "@openuidev/react-lang";
import { Check, Circle, CircleDot, Clock, X, type LucideIcon } from "lucide-react";
import { z } from "zod/v4";
import { Markdown } from "./MarkDownRenderer";

/**
 * `Steps([StepsItem(title, details, status?)])`: a plan, progress, a checklist
 * (card B3 of the output-nodes plan). Steps is the kit's own list (its classes,
 * its connector line); what is added is the status. An item with a status draws
 * a mark in the place of its number: a check on the ok tint when done, a ringed
 * dot in the ink when under way, a cross on the danger tint when failed, a
 * clock in the wait ink when it waits for someone, a hollow ring when to come.
 * Each is told apart by its shape as much as by its colour, with its word for
 * a screen reader. (The frieze's dashes, which a terminal's step strip draws,
 * said nothing on their own beside a title: a plan reads as a checklist.) An
 * item with none keeps the kit's number.
 *
 * `StepsItem` draws nothing on its own, as in the kit, and the kit's `Steps`
 * reads the item's title and details itself, so the item's new `status` needs
 * this `Steps`.
 */

export const STATUSES = ["done", "active", "failed", "waiting", "todo"] as const;
export type StepStatus = (typeof STATUSES)[number];

/** Each status as a mark: its shape, its ink (a palette token) and its word. */
export const STATUS_MARK: Record<StepStatus, { Icon: LucideIcon; ink: string; word: string }> = {
  done: { Icon: Check, ink: "var(--dp-ok)", word: "Done" },
  active: { Icon: CircleDot, ink: "var(--dp-accent-ink)", word: "In progress" },
  failed: { Icon: X, ink: "var(--dp-danger)", word: "Failed" },
  waiting: { Icon: Clock, ink: "var(--dp-wait)", word: "Waiting" },
  todo: { Icon: Circle, ink: "var(--dp-text-3)", word: "To do" },
};

export const StepsItem = defineComponent({
  name: "StepsItem",
  description: "One step: its title, its details (inline Markdown), and its status: done, active, failed, waiting or todo.",
  props: z.object({ title: z.string(), details: z.string(), status: z.enum(STATUSES).optional() }),
  component: () => null,
});

interface StepElement {
  props?: { title?: unknown; details?: unknown; status?: unknown };
}

export function StepsView({ items, renderNode }: { items: unknown; renderNode: (value: unknown) => React.ReactNode }) {
  const steps = (Array.isArray(items) ? (items as StepElement[]) : []).filter((step) => step?.props);
  return (
    <div className="openui-steps-container">
      <div className="openui-steps">
        {steps.map((step, i) => {
          const status = (STATUSES as readonly unknown[]).includes(step.props?.status) ? (step.props!.status as StepStatus) : null;
          const mark = status ? STATUS_MARK[status] : null;
          const details = step.props?.details;
          return (
            <div key={i} className="openui-step-item" data-status={status ?? undefined}>
              <div className="openui-step-connector">
                <div className="openui-step-number">
                  {mark ? (
                    <div className="dp-step-mark" data-status={status} style={{ color: mark.ink }} title={mark.word}>
                      <mark.Icon aria-hidden />
                      <span className="sr-only">{mark.word}</span>
                    </div>
                  ) : (
                    <div className="openui-step-number-inner">{i + 1}</div>
                  )}
                </div>
                <div className="openui-connector-line" />
              </div>
              <div className="openui-step-content">
                <span className="openui-step-title" style={status === "todo" ? { color: "var(--openui-text-neutral-secondary)" } : { color: "var(--openui-text-neutral-primary)" }}>
                  {String(step.props?.title ?? "")}
                </span>
                <div className="openui-step-details">{typeof details === "string" ? <Markdown text={details} /> : renderNode(details)}</div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export const Steps = defineComponent({
  name: "Steps",
  description: "A plan, progress or a checklist: Steps([StepsItem(title, details, status?)]).",
  props: z.object({ items: z.array(StepsItem.ref) }),
  component: ({ props, renderNode }) => <StepsView items={props.items} renderNode={renderNode} />,
});
