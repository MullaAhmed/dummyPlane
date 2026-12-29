// What a new chat starts in, in the page: Auto as on the canvas, or stricter where the app says its project's Default preset is
// (src/chat/client/starts.ts). Nothing looser can be picked, as the app would start it in the stricter one all the same. A
// browser of the person's starts one that asks first: letting it do more is done on the PC.
import { chatModeNamed, type Mode } from "./mode";

/** By the page's own names. Plan only is none of them: such a chat asks first, and only plans besides (its interaction mode). */
type PageMode = "approval-required" | "auto-accept-edits" | "auto";
const NAMES: Readonly<Record<Mode, PageMode>> = { plan: "approval-required", asks: "approval-required", edits: "auto-accept-edits", auto: "auto" };
const LOOSER: readonly PageMode[] = ["approval-required", "auto-accept-edits", "auto"];

/** The most a new chat of `project` starts in, and starts in unless less is picked; asks first until the app said. */
export function newModeIn(starts: Readonly<Record<string, string>> | null, project: string | null, inWindow: boolean): PageMode {
  const said = inWindow && project !== null && starts && Object.hasOwn(starts, project) ? chatModeNamed(starts[project]!) : null;
  return NAMES[said ?? "asks"];
}

/** What is picked for it, held to `most`; `most` with nothing picked, or full access, which nobody picks here. */
export const heldTo = (picked: string | null, most: PageMode): PageMode => {
  const at = LOOSER.indexOf(picked as PageMode);
  return at < 0 ? most : LOOSER[Math.min(at, LOOSER.indexOf(most))]!;
};

/** The page's own options, those past `most` greyed with `why`, after Plan only, the strictest: any new chat may be started in it. */
export const optionsUpTo = <T extends { mode: string; label?: string; description?: string; disabledReason?: string }>(options: readonly T[], most: string, why: string, plan?: { label: string; description: string } | null): readonly T[] => {
  const offered = options.map((one) => (LOOSER.indexOf(one.mode as PageMode) > LOOSER.indexOf(most as PageMode) ? { ...one, disabledReason: why } : one));
  const asks = offered.find((one) => one.mode === "approval-required");
  return plan && asks ? [{ ...asks, ...plan, mode: "plan" }, ...offered] : offered;
};

/** What a new chat's picker says is picked: Plan only, which the page keeps as how the chat interacts, or the page's own mode. */
export const draftMode = (mode: string, interaction: string | undefined): string => (interaction === "plan" ? "plan" : mode);
