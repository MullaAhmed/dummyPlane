import { TriangleAlert, X } from "lucide-react";
import { fullAutoMessages } from "@/agents/fullAutoMessages";
import { turnOff, useFullAuto } from "@/agents/fullAutoStore";
import { useMessages } from "@/i18n";
import { Hint } from "./buttons";

/**
 * The title bar's mark while Full auto is on: the word in the waiting amber, and × that turns it off at once. While
 * Rust could not say whether it is on, the mark says that, with the same ×. Nothing while it is off.
 */
export function FullAutoMark() {
  const t = useMessages(fullAutoMessages);
  const on = useFullAuto((state) => state.on);
  const unread = useFullAuto((state) => !state.known && state.unread);
  if (!on && !unread) return null;
  return (
    <div
      data-full-auto-mark={unread ? "unread" : ""}
      className="mr-2 flex h-7 shrink-0 items-center self-center rounded-full border pl-2 text-(length:--text-ui) font-medium"
      style={{ borderColor: "var(--dp-wait-mark, var(--dp-wait))", color: "var(--dp-wait)", background: "color-mix(in oklab, var(--dp-wait) 12%, transparent)" }}
    >
      <Hint label={unread ? t.unread.markTip : t.markTip} side="bottom">
        <span className="flex items-center gap-1.5">
          <TriangleAlert aria-hidden className="size-3.5" />
          {unread ? t.unread.mark : t.mark}
        </span>
      </Hint>
      <Hint label={t.turnOff} side="bottom">
        <button
          type="button"
          aria-label={t.turnOff}
          onClick={() => void turnOff()}
          className="ml-1 flex size-7 items-center justify-center rounded-full hover:bg-dp-hover focus-visible:outline-2 focus-visible:outline-offset-[-2px]"
        >
          <X aria-hidden className="size-3.5" />
        </button>
      </Hint>
    </div>
  );
}
