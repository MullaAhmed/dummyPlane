import { CircleCheck, Info, LayoutPanelTop, OctagonAlert, TriangleAlert } from "lucide-react";
import { useMessages } from "@/i18n";
import type { Tone } from "@/openui/tones";
import { outputMessages } from "./messages";

/**
 * The glyph at the head of an output node's header: the node's own (a panel)
 * until its program has a verdict, then the verdict's mark, told apart by its
 * shape as much as its colour: a check, a triangle, an octagon, an "i". A
 * neutral verdict keeps the panel: it is a note, not a state.
 */
const MARK = {
  success: { Icon: CircleCheck, ink: "text-dp-ok" },
  warning: { Icon: TriangleAlert, ink: "text-dp-wait" },
  danger: { Icon: OctagonAlert, ink: "text-dp-danger" },
  info: { Icon: Info, ink: "text-dp-accent-ink" },
} as const;

export function VerdictMark({ tone }: { tone: Tone | null }) {
  const t = useMessages(outputMessages);
  if (tone === null || tone === "neutral") return <LayoutPanelTop aria-hidden className="size-4 shrink-0 text-dp-text-2" />;
  const { Icon, ink } = MARK[tone];
  return <Icon role="img" aria-label={t.verdict[tone]} data-verdict={tone} className={`size-4 shrink-0 ${ink}`} />;
}
