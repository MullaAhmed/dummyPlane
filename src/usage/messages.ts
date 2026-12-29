import { defineMessages } from "@/i18n";
import type { PlanWindow } from "./plans";

/** A Codex plan window by its length: "5 hours", "Week", "30 days", else its own length. */
const lengthOf = (minutes: number) =>
  minutes === 10080 ? "Week" : minutes % 1440 === 0 ? `${minutes / 1440} days` : minutes % 60 === 0 ? `${minutes / 60} hours` : `${minutes} min`;

type Named = Pick<PlanWindow, "kind" | "model" | "minutes">;

export const usageMessages = defineMessages({
  unknownModel: "Unknown model",
  /** A plan's window where there is little room (the title bar): "Session", "Week", "Fable", "5 hours". */
  short: ({ kind, model, minutes }: Named): string => (kind === "session" ? "Session" : kind === "week" ? "Week" : kind === "spend" ? "Spend" : kind === "model" ? model! : lengthOf(minutes!)),
  /** The same in full, as the Usage page names it: "Week, all models", "Week, Fable". */
  whole: ({ kind, model, minutes }: Named): string =>
    kind === "session" ? "Session" : kind === "week" ? "Week, all models" : kind === "spend" ? "Monthly spend" : kind === "model" ? `Week, ${model}` : lengthOf(minutes!),
});
