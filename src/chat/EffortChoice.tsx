import { memo, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import { effortLevelsShown } from "@/agents/modelEfforts";
import { canvasMessages } from "@/canvas/messages";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useMessages } from "@/i18n";
import { useNativeKeyDown } from "@/lib/useNativeKeyDown";
import type { EffortLevel } from "@/mission/router";
import { chatMessages } from "./messages";

/** The menu's first line: no level of the chat's own. */
const OWN = "own";

/**
 * How hard the chat's next turns think, beside its model: the levels of the Edit panel's slider, which sets the same
 * thing. With none chosen the button says "Effort", never "Auto", which is a permission's name (`./ModeChoice`).
 */
export const EffortChoice = memo(function EffortChoice({ model, effort, setEffort }: { model: string; effort?: EffortLevel; setEffort: (effort: EffortLevel | undefined) => void }) {
  const t = useMessages(chatMessages).field;
  const names = useMessages(canvasMessages).selection.efforts;
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  // On the canvas no key of a chat climbs past it, the menu's own opening keys included: they are heard here.
  useNativeKeyDown(trigger, (event) => {
    if (event.key !== "Enter" && event.key !== " " && event.key !== "ArrowDown") return;
    event.preventDefault();
    setOpen(true);
  });
  const levels = effortLevelsShown(null, model, false);
  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>
        <Button ref={trigger} type="button" size="xs" variant="ghost" data-chat-effort={effort ?? OWN} aria-label={`${t.effort}: ${effort ? names[effort] : t.effortOwn}`} className="min-w-0 shrink text-dp-text-2">
          <span className="truncate">{effort ? names[effort] : t.effort}</span>
          <ChevronDown aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" side="top" className="min-w-52">
        <DropdownMenuLabel>{t.effortHint}</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={effort ?? OWN} onValueChange={(picked) => setEffort(levels.find((level) => level === picked))}>
          <DropdownMenuRadioItem value={OWN} className="items-start">
            <span className="flex min-w-0 flex-col gap-0.5">
              {t.effortOwn}
              <span className="text-xs leading-4 text-dp-text-2">{t.effortOwnHint}</span>
            </span>
          </DropdownMenuRadioItem>
          {levels.map((level) => (
            <DropdownMenuRadioItem key={level} value={level}>
              {names[level]}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
});
