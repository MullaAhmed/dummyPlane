import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";
import type { PillTone } from "./pill";

/** Where an agent stands, as its dot shows it. */
export type DotState = "working" | "waiting" | "idle" | "done" | "starting" | "stopped" | "asleep" | "error";

/**
 * The signature of dummyPlane (unslop direction): one 8px dot per agent, the
 * same in a terminal's header, its minimized card and the agents panel. Shape
 * carries the state as much as colour does, so states stay apart in every
 * palette (in calm the ink, the ok green and the text are all greens):
 * solid while the process lives, a ring once it rests (Ready), a hollow square
 * once its process ended (Exited, Stopped: the stop mark, a step quieter than
 * the ring), a solid square on error, and a solid dot inside a ring while it
 * waits for the user: the state
 * the product most needs to surface reads without its colour, or its motion.
 * Only a waiting agent's dot moves, a slow breath of its opacity; under
 * reduced motion a slower, shallower one (dp-breath, index.css), nothing else.
 * Its ring is an outline: off the layout, so the dot keeps its 8px place, and
 * with a clear gap that shows whatever ground it sits on.
 * A stopped agent's square is a step quieter than an idle one's ring by its ink
 * (text-3 for text-2), never by opacity: a faded ring fell to 2.5:1
 * (legibility.test.ts). Exited needs an action (Resume) and Ready does not: the
 * two marks differ in shape, not in tint alone.
 */
const LOOK: Record<DotState, string> = {
  working: "rounded-full bg-dp-accent",
  waiting:
    "rounded-full bg-dp-wait-mark outline-[1.5px] outline-offset-1 outline-dp-wait-mark motion-safe:animate-pulse motion-reduce:animate-[dp-breath_3s_ease-in-out_infinite]",
  idle: "rounded-full border-[1.5px] border-dp-text-2",
  done: "rounded-full border-[1.5px] border-dp-ok-mark",
  // Not running yet: the quiet ring (text-3), as a stopped agent's was before it took the square; a process that ended is the square.
  starting: "rounded-full border-[1.5px] border-dp-text-3",
  stopped: "rounded-xs border-[1.5px] border-dp-text-3",
  // Asleep: stopped to free its memory, a message wakes it. Round, as what can go on, its line broken: no square, which says ended.
  asleep: "rounded-full border-[1.5px] border-dashed border-dp-text-3",
  error: "rounded-xs bg-dp-danger-mark",
};

/** Twice the size, its line with it: a ring's or a square's border, the waiting ring's outline; a solid mark has none. */
const LARGE = (state: DotState) => cn("size-4", state === "waiting" ? "outline-2 outline-offset-2" : state !== "working" && state !== "error" && "border-2");

/** The dot of a status pill's tone: one look for the two working tones. */
export const DOT_OF_TONE: Record<PillTone, DotState> = {
  live: "idle",
  ready: "idle",
  working: "working",
  workingIndigo: "working",
  waiting: "waiting",
  starting: "starting",
  stopped: "stopped",
  asleep: "asleep",
  done: "done",
  failed: "error",
};

/**
 * Beside its word (a header, a card) the dot is decoration and hidden from
 * screen readers; alone (the `@` list), it takes a `label` and is named. `large`: 16px, for a card read from afar
 * (a terminal on a zoomed-out canvas), the same shapes with a line as much thicker.
 */
export function StatusDot({ state, label, large = false, className, ...rest }: { state: DotState; label?: string; large?: boolean } & ComponentProps<"span">) {
  const naming = label ? { role: "img", "aria-label": label, title: label } : { "aria-hidden": true };
  return <span {...rest} {...naming} data-status={state} className={cn("size-2 shrink-0", LOOK[state], large && LARGE(state), className)} />;
}
