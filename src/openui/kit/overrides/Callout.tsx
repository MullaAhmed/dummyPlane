import { defineComponent } from "@openuidev/react-lang";
import { openuiLibrary } from "@openuidev/react-ui/genui-lib";
import { CircleCheck, Info, OctagonAlert, TriangleAlert, type LucideIcon } from "lucide-react";
import { z } from "zod/v4";
import type { Tone } from "../../tones";
import { Markdown } from "./MarkDownRenderer";

/**
 * `Callout(variant, title, description)` and `TextCallout(variant?, title?,
 * description?)`: the verdict of an output, drawn as its headline.
 *
 * The kit draws both as a quote: a 2 px stripe down the left and a title in the
 * tone's ink at body size, which in an output read as one more paragraph, not
 * as the answer. Here the verdict is a pane on the tone's tint, edged in the
 * tone, with the tone's mark (the same shapes as the node header's: a check, a
 * triangle, an octagon, an "i") and its title a step above everything under it,
 * in the text ink: the tone is said by the mark and the pane, never by coloured
 * words. A neutral one is a quiet note with no mark.
 *
 * The Callout is without the kit's reactive `visible` (which invites
 * `$variables`); `error` and `danger` are both the danger look (the kit draws
 * `error` as a warning).
 */

const MARK: Record<Exclude<Tone, "neutral">, LucideIcon> = { success: CircleCheck, warning: TriangleAlert, danger: OctagonAlert, info: Info };
const TONE_OF: Record<string, Tone> = { info: "info", success: "success", warning: "warning", error: "danger", danger: "danger", neutral: "neutral" };

export function CalloutView({ variant, title, description }: { variant?: unknown; title?: unknown; description?: unknown }) {
  const tone = TONE_OF[String(variant ?? "neutral")] ?? "neutral";
  const Icon = tone === "neutral" ? null : MARK[tone];
  const head = typeof title === "string" ? title.trim() : "";
  const text = typeof description === "string" ? description.trim() : "";
  if (!head && !text) return null;
  return (
    <div className="dp-callout" data-tone={tone} role="note">
      {Icon && <Icon aria-hidden className="dp-callout-mark" />}
      <div className="dp-callout-body">
        {head && <div className="dp-callout-title">{head}</div>}
        {text && (
          <div className="dp-callout-text">
            <Markdown text={text} />
          </div>
        )}
      </div>
    </div>
  );
}

export const Callout = defineComponent({
  name: "Callout",
  description: "The verdict, drawn as the output's headline: variant info, success, warning, error or neutral, a title of a few words, and a description of a sentence or two (inline Markdown). One per output, first; two at most.",
  props: z.object({ variant: z.enum(["info", "success", "warning", "error", "danger", "neutral"]), title: z.string(), description: z.string() }),
  component: ({ props }) => <CalloutView {...props} />,
});

export const TextCallout = defineComponent({
  name: "TextCallout",
  description: "A one-line verdict with no title: TextCallout(variant, null, \"34 of 120 files are migrated.\").",
  // The kit's own schema, the same object: the library knows a component by it.
  props: openuiLibrary.components.TextCallout.props,
  component: ({ props }) => <CalloutView {...(props as { variant?: unknown; title?: unknown; description?: unknown })} />,
});
