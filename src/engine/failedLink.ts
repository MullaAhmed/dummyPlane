import { messages } from "@/i18n";
import type { ChatLink } from "./chatStore";
import { messageOf } from "./connection";
import { engineMessages } from "./messages";

/** The path `engine_start` looked at, when it says the engine is missing (`engine-missing: <path>`). */
export function missingEnginePath(error: unknown): string | null {
  const match = /engine-missing:\s*([\s\S]*)$/.exec(messageOf(error));
  return match ? match[1].trim() : null;
}

/** A failure to reach the engine: what `engine_start` said without its code, in the app's words where it has some. */
export function failedLink(error: unknown): ChatLink {
  const path = missingEnginePath(error);
  if (path !== null) return { state: "missing", path };
  const [, code, detail] = /^engine-(\w+):\s*([\s\S]*)$/.exec(messageOf(error)) ?? [];
  const t = messages(engineMessages);
  if (code === "fetch") return { state: "getFailed", reason: whyNotGot(detail) };
  if (code === "owned") return { state: "error", message: t.owned, told: true };
  if (code === "version") return { state: "error", message: `${t.version} (${detail})` };
  return { state: "error", message: detail ?? messageOf(error) };
}

/** Why the engine could not be got, from the one word its error starts with (`agents::engine_fetch`). */
function whyNotGot(detail: string): string {
  const t = messages(engineMessages).notGot;
  const [, word, rest] = /^(\w+)\s*([\s\S]*)$/.exec(detail) ?? [];
  switch (word) {
    case "offline":
      return t.offline;
    case "cut":
      return t.cut;
    case "wrong":
      return t.wrong;
    case "refused":
      return t.refused(rest);
    case "room":
      return t.room(rest);
    case "disk":
      return t.disk(rest);
    default:
      return detail;
  }
}
