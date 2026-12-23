import { useState } from "react";
import { Bot, Info } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { Sender } from "@/engine/together/sender";
import { useMessages } from "@/i18n";
import { cn } from "@/lib/utils";
import { chatMessages } from "./messages";

/** Longer than this, it opens on its first lines: agents write each other long briefs. */
const isLong = (text: string) => text.length > 420 || text.split("\n").length > 6;

/** "Batman sent a message", "Joker reported: done": who sent it and what it is, in words. */
export function useSenderWords() {
  const t = useMessages(chatMessages).sender;
  return (sender: Sender): string => {
    if (sender.from === "app") return t.app;
    if (sender.from === "claimed") return t.claimed(sender.name);
    if (sender.what === "report") return t.report(t.status[sender.status as keyof typeof t.status] ?? sender.status);
    return sender.what === "task" ? t.task : t.message;
  };
}

/**
 * A message the person did not write: another agent's in a card across the page under its name, dummyPlane's own as a
 * quiet line. Neither stands where the person's own words do, at the right.
 */
export function SenderRow({ sender }: { sender: Sender }) {
  const t = useMessages(chatMessages).sender;
  const words = useSenderWords();
  const [open, setOpen] = useState(false);
  const long = isLong(sender.text);
  const more = long && (
    <Button type="button" size="xs" variant="ghost" aria-expanded={open} className="mt-1 -ml-1.5 text-dp-text-2" onClick={() => setOpen(!open)}>
      {open ? t.less : t.all}
    </Button>
  );
  if (sender.from === "app")
    return (
      <div data-chat-sender="app" className="flex min-w-0 flex-1 items-start gap-1.5 text-xs leading-4 text-dp-text-3">
        <Info aria-hidden className="mt-0.5 size-3 shrink-0" />
        <div className="min-w-0">
          <span className="sr-only">{words(sender)}: </span>
          <p className={cn("break-words whitespace-pre-wrap select-text", long && !open && "line-clamp-2")}>{sender.text}</p>
          {more}
        </div>
      </div>
    );
  if (sender.from === "claimed")
    return (
      <article data-chat-sender="claimed" title={t.unchecked} className="min-w-0 flex-1 rounded-lg border border-dashed border-dp-line px-3 py-2">
        <header className="flex min-w-0 items-center gap-1.5 text-xs text-dp-text-2">
          <Bot aria-hidden className="size-3.5 shrink-0" />
          <span className="min-w-0 truncate">{words(sender)}</span>
        </header>
        <p className={cn("mt-1 text-(length:--text-ui) leading-5 break-words whitespace-pre-wrap text-dp-text-2 select-text", long && !open && "line-clamp-6")}>{sender.text}</p>
        {more}
      </article>
    );
  return (
    <article data-chat-sender="agent" className="min-w-0 flex-1 rounded-lg border border-dp-line px-3 py-2">
      <header className="flex min-w-0 items-center gap-1.5 text-xs text-dp-text-2">
        <Bot aria-hidden className="size-3.5 shrink-0" />
        <span title={sender.name} className="min-w-0 truncate font-medium text-dp-text">
          {sender.name}
        </span>
        <span className={cn("shrink-0", sender.what === "report" && sender.status === "failed" && "text-dp-danger")}>{words(sender)}</span>
      </header>
      <p className={cn("mt-1 text-(length:--text-ui) leading-5 break-words whitespace-pre-wrap text-dp-text-2 select-text", long && !open && "line-clamp-6")}>{sender.text}</p>
      {more}
    </article>
  );
}
