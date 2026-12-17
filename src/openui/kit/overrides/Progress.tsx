import { defineComponent } from "@openuidev/react-lang";
import { z } from "zod/v4";
import { cn } from "@/lib/utils";
import { TONES, TONE_FILL, type Tone } from "../../tones";

/**
 * `Progress(value, max?, label?, variant?)`: a ratio against its limit (card
 * B3 of the output-nodes plan). The kit has none. The bar is the accent, or its
 * variant's ink when the ratio is news (coverage under its floor, a quota
 * nearly spent); out of a max other than 100 the figures show beside the
 * share. A value or a max that is no finite number reads as 0, and the share
 * stays between 0 and 100.
 */

const finite = (value: unknown, fallback: number) => (typeof value === "number" && Number.isFinite(value) ? value : fallback);
const figure = (value: number) => value.toLocaleString("en-US");

/** The share of a ratio, in percent: clamped to 0..100, 0 for what is no number. */
export function shareOf(value: unknown, max: unknown): { value: number; max: number; percent: number } {
  const limit = finite(max, 100) > 0 ? finite(max, 100) : 100;
  const now = Math.min(Math.max(finite(value, 0), 0), limit);
  return { value: now, max: limit, percent: Math.round((now / limit) * 100) };
}

export function ProgressView(props: { value: unknown; max?: unknown; label?: unknown; variant?: unknown }) {
  const { value, max, percent } = shareOf(props.value, props.max);
  const label = typeof props.label === "string" ? props.label : "";
  const tone = (TONES as readonly unknown[]).includes(props.variant) ? (props.variant as Tone) : null;
  return (
    <div className="flex min-w-0 flex-col gap-1.5" data-dp-progress>
      <div className="flex items-baseline justify-between gap-2 text-xs">
        <span className="truncate text-dp-text">{label}</span>
        {/* Figures are mono and tabular, the label is the UI sans (F-37). */}
        <span className="flex shrink-0 items-baseline gap-1.5 font-mono tabular-nums">
          {max !== 100 && <span className="text-dp-text-2">{`${figure(value)} / ${figure(max)}`}</span>}
          <span className="font-medium text-dp-text">{percent}%</span>
        </span>
      </div>
      <div role="progressbar" aria-label={label || undefined} aria-valuemin={0} aria-valuemax={max} aria-valuenow={value} className="h-1.5 overflow-hidden rounded-full bg-dp-line">
        <div className={cn("h-full rounded-full", tone ? TONE_FILL[tone] : "bg-dp-accent")} style={{ width: `${percent}%` }} />
      </div>
    </div>
  );
}

export const Progress = defineComponent({
  name: "Progress",
  description: "A ratio against its limit: value out of max (100 by default), an optional label, and a variant (warning, danger…) when the ratio is news.",
  props: z.object({ value: z.number(), max: z.number().optional(), label: z.string().optional(), variant: z.enum(TONES).optional() }),
  component: ({ props }) => <ProgressView {...props} />,
});
