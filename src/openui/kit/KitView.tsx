import { Renderer, type ParseResult } from "@openuidev/react-lang";
import { useCallback, type MouseEvent } from "react";
import { cn } from "@/lib/utils";
import { openLink, useOutputActions } from "../actions";
import { KitTheme } from "./KitTheme";
import { kitLibrary } from "./library";

/**
 * A program of OpenUI's kit, drawn in the app's palette (card B1 of the
 * output-nodes plan). Its text comes from an agent, so it is data: the kit's
 * actions reach the world only through `onAction`, and only two do, on the
 * user's click: `@ToAssistant("…")` types its message into the agent's
 * terminal (`OutputActions.send`), and `@OpenUrl("https://…")` opens the
 * browser (`openLink`, which refuses anything but http(s)). Nothing else
 * does anything.
 */
export interface KitViewProps {
  text: string;
  /** The text is still arriving: a name used before it is defined is not an error yet. */
  isStreaming?: boolean;
  /** A panel's small print: the kit's compact theme. */
  compact?: boolean;
  className?: string;
  /** Called whenever the program is read again (the output node reads its verdict from it). */
  onParseResult?: (result: ParseResult | null) => void;
}

/** What the kit tells `onAction`: the two steps dummyPlane lets through, and anything else it ignores. */
interface KitAction {
  type: string;
  humanFriendlyMessage?: string;
  params?: Record<string, unknown>;
}

/** A label for what a click sent, from the message: the toast says what was sent. */
const labelOf = (message: string) => (message.length > 48 ? `${message.slice(0, 47)}…` : message);

export function KitView({ text, isStreaming = false, compact = false, className, onParseResult }: KitViewProps) {
  const { send } = useOutputActions();
  const onAction = useCallback(
    (event: KitAction) => {
      if (event.type === "continue_conversation" && typeof event.humanFriendlyMessage === "string" && event.humanFriendlyMessage.trim()) send?.(event.humanFriendlyMessage, labelOf(event.humanFriendlyMessage));
      else if (event.type === "open_url" && typeof event.params?.url === "string") openLink(event.params.url);
    },
    [send],
  );
  /**
   * A link of the kit's Markdown is an `<a href target="_blank">` that never
   * calls preventDefault: in the webview it would navigate or open a window.
   * Caught on the way down, before the kit's own handlers: only the opener
   * opens it, and only an http(s) address.
   */
  const guardLinks = useCallback((event: MouseEvent<HTMLElement>) => {
    const link = (event.target as Element | null)?.closest?.("a[href]");
    if (!link) return;
    // The one way a link opens: a part's own click handler below it never runs, so a link opens once.
    event.preventDefault();
    event.stopPropagation();
    openLink(link.getAttribute("href") ?? "");
  }, []);
  return (
    <div data-openui data-compact={compact ? "" : undefined} className={cn("flex min-w-0 flex-col", className)} onClickCapture={guardLinks} onAuxClickCapture={guardLinks}>
      <KitTheme compact={compact}>
        <Renderer response={text} library={kitLibrary} isStreaming={isStreaming} onAction={onAction as never} onParseResult={onParseResult} publishObservability={false} />
      </KitTheme>
    </div>
  );
}
