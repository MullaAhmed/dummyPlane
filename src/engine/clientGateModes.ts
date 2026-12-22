/** The modes the Chat view's gate gives (`./clientGate.ts`): pure, so the tests read them without the app. */
import type { ChatMode } from "@/nodes/types";
import { modeSettings, stricter } from "./chatMode";
import type { Raw } from "./reducer";

const text = (value: unknown) => (typeof value === "string" && value ? value : undefined);
const MODE_OF_RUNTIME: Record<string, ChatMode> = { "approval-required": "asks", "auto-accept-edits": "edits", auto: "auto", "full-access": "auto" };

/** The mode a payload asks for, as dummyPlane names it. */
export function modeAsked(payload: Raw): ChatMode {
  if (payload.interactionMode === "plan") return "plan";
  return MODE_OF_RUNTIME[text(payload.runtimeMode) ?? ""] ?? "asks";
}

/** A mode capped at `ceiling`, as the engine takes it. */
export function capped(payload: Raw, ceiling: ChatMode): Raw {
  const settings = modeSettings(stricter(modeAsked(payload), ceiling));
  const out: Raw = { ...payload, runtimeMode: settings.runtimeMode };
  // A thread made, or a launch, carries both; a mode change carries the one it changes.
  if ("interactionMode" in payload || payload.type === "thread.create" || !("type" in payload)) out.interactionMode = settings.interactionMode;
  return out;
}

