import { useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useMessages } from "@/i18n";
import { useNativeKeyDown } from "@/lib/useNativeKeyDown";
import { chatMessages } from "./messages";
import type { ChatMode } from "./shown";

/** From the one that asks nothing to the one that does nothing, as a person reads down a list of how far it may go. */
const MODES: readonly ChatMode[] = ["auto", "edits", "asks", "plan"];

/**
 * How far the chat goes without asking. Each says what it does, and Auto what it still asks for and what it does not
 * see: it is the one a new chat starts in, and nobody should learn that from what it did. Full access is not offered.
 */
export function ModeChoice({ mode, setMode }: { mode: ChatMode; setMode: (mode: ChatMode) => void }) {
  const t = useMessages(chatMessages).mode;
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  // On the canvas no key of a chat climbs past it, the menu's own opening keys included: they are heard here.
  useNativeKeyDown(trigger, (event) => {
    if (event.key !== "Enter" && event.key !== " " && event.key !== "ArrowDown") return;
    event.preventDefault();
    setOpen(true);
  });
  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>
        <Button ref={trigger} type="button" size="xs" variant="ghost" data-chat-mode={mode} aria-label={`${t.label}: ${t.names[mode]}`} className="min-w-0 shrink text-dp-text-2">
          <span className="truncate">{t.names[mode]}</span>
          <ChevronDown aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" side="top" className="w-80">
        <DropdownMenuLabel>{t.hint}</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={mode} onValueChange={(next) => setMode(next as ChatMode)}>
          {MODES.map((one) => (
            <DropdownMenuRadioItem key={one} value={one} data-mode={one} className="items-start">
              <span className="flex min-w-0 flex-col gap-0.5">
                <span>{t.names[one]}</span>
                {t.does[one].map((line) => (
                  <span key={line} className="text-xs leading-4 text-dp-text-2">
                    {line}
                  </span>
                ))}
              </span>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
