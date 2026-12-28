import { useState } from "react";
import { Archive } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useMessages } from "@/i18n";
import { chatMessages } from "./messages";

/** The one press. Pressed, it waits for the engine's word, and is there again when it failed. */
export function TakeOutButton({ press, className }: { press: () => Promise<boolean> | void; className?: string }) {
  const t = useMessages(chatMessages).archived;
  const [going, setGoing] = useState(false);
  const go = () => {
    setGoing(true);
    void Promise.resolve(press()).finally(() => setGoing(false));
  };
  return (
    <Button type="button" size="xs" variant="outline" className={className} disabled={going} onClick={go}>
      {t.takeOut}
    </Button>
  );
}

/** In the place of the field: an archived chat is read, and takes no message until it is out. */
export function ArchivedBar({ press }: { press: () => Promise<boolean> | void }) {
  const t = useMessages(chatMessages).archived;
  return (
    <div data-chat-archived="" role="status" className="flex min-h-9 flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-dp-line px-3 py-1.5 text-(length:--text-ui) text-dp-text">
      <Archive aria-hidden className="size-4 shrink-0 text-dp-text-2" />
      <span className="font-medium">{t.word}</span>
      <TakeOutButton press={press} className="ml-auto" />
    </div>
  );
}
