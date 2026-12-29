import type { ChatMode } from "@/nodes/types";

/** Strictest first: a plan writes nothing, `asks` asks, `edits` writes files unasked, `auto` judges by itself. */
const MODES: readonly ChatMode[] = ["plan", "asks", "edits", "auto"];

export const stricter = (a: ChatMode, b: ChatMode): ChatMode => MODES[Math.min(MODES.indexOf(a), MODES.indexOf(b))];
