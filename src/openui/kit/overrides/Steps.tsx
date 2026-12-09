import { defineComponent } from "@openuidev/react-lang";
import { z } from "zod/v4";
import { STEP_LOOK } from "@/components/marks";
import { cn } from "@/lib/utils";
import { Markdown } from "./MarkDownRenderer";

/**
 * `Steps([StepsItem(title, details, status?)])`: a plan, progress, a checklist
 * (card B3 of the output-nodes plan). Steps is the kit's own list (its classes,
 * its connector line); what is added is the status. An item with a status draws
 * the app's step mark in the place of its number, the segment of its frieze
 * (`STEP_LOOK`: done a thin segment, under way a thicker one, to come dashed,
 * failed ending on a stop), told apart by its shape as much as by its colour,
 * with its word for a screen reader. An item with none keeps the kit's number.
 *
 * `StepsItem` draws nothing on its own, as in the kit, and the kit's `Steps`
 * reads the item's title and details itself, so the item's new `status` needs
 * this `Steps`.
 */

export const STATUSES = ["done", "active", "failed", "waiting", "todo"] as const;
export type StepStatus = (typeof STATUSES)[number];

/** Each status as the frieze draws it: its shape and its colour (the frieze's own inks; waiting is a step to come, in the wait ink). */
export const STATUS_MARK: Record<StepStatus, { look: keyof typeof STEP_LOOK; ink: string; word: string }> = {
  done: { look: "fait", ink: "var(--dp-ok)", word: "Done" },
  active: { look: "en_cours", ink: "var(--dp-accent)", word: "In progress" },
  failed: { look: "echec", ink: "var(--dp-danger)", word: "Failed" },
  waiting: { look: "a_venir", ink: "var(--dp-wait)", word: "Waiting" },
  todo: { look: "a_venir", ink: "var(--dp-text-3)", word: "To do" },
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
                    <div className="flex h-6 w-6 items-center justify-center" style={{ color: mark.ink }} title={mark.word}>
                      <span aria-hidden className={cn(STEP_LOOK[mark.look])} />
                      <span className="sr-only">{mark.word}</span>
                    </div>
                  ) : (
                    <div className="openui-step-number-inner">{i + 1}</div>
                  )}
                </div>
                <div className="openui-connector-line" />
              </div>
              <div className="openui-step-content">
                <span className="openui-step-title" style={status === "done" || status === "todo" ? { color: "var(--openui-text-neutral-secondary)" } : { color: "var(--openui-text-neutral-primary)" }}>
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
