import { memo, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import { effortLevelsShown, engineEffort, fitEffort } from "@/agents/modelEfforts";
import { EffortSlider } from "@/canvas/EffortSlider";
import { canvasMessages } from "@/canvas/messages";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useMessages } from "@/i18n";
import { useNativeKeyDown } from "@/lib/useNativeKeyDown";
import { useProxyModels } from "@/modelProxy/models";
import { readEffort, type EffortLevel } from "@/mission/router";
import { chatMessages } from "./messages";

/**
 * How hard the chat's next turns think, beside its model: the button says the level, always one, and opens the Edit
 * panel's slider, which sets the same thing. A chat with none yet is given one as it is shown (`settleEffort`); until
 * then the engine's default stands here.
 */
export const EffortChoice = memo(function EffortChoice({ model, effort: chosen, setEffort }: { model: string; effort?: EffortLevel; setEffort: (effort: EffortLevel) => void }) {
  // Read again with the proxy's list, which says the levels of its models.
  useProxyModels((state) => state.list);
  const effort = readEffort(fitEffort(model, chosen ?? engineEffort(model))) ?? engineEffort(model);
  const t = useMessages(chatMessages).field;
  const names = useMessages(canvasMessages).selection.efforts;
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  // On the canvas no key of a chat climbs past it, its opening keys included: they are heard here.
  useNativeKeyDown(trigger, (event) => {
    if (event.key !== "Enter" && event.key !== " " && event.key !== "ArrowDown") return;
    event.preventDefault();
    setOpen(true);
  });
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button ref={trigger} type="button" size="xs" variant="ghost" data-chat-effort={effort} aria-label={`${t.effort}: ${names[effort]}`} className="min-w-0 shrink text-dp-text-2">
          <span className="truncate">{names[effort]}</span>
          <ChevronDown aria-hidden />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        side="top"
        sideOffset={6}
        aria-label={t.effort}
        className="flex w-72 flex-col gap-1.5"
        // The thumb first: the arrows move it at once.
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          (event.currentTarget as HTMLElement).querySelector<HTMLElement>("[role=slider]")?.focus();
        }}
      >
        <p className="text-xs leading-4 text-dp-text-2">{t.effortHint}</p>
        <EffortSlider settled levels={effortLevelsShown(null, model, false)} value={effort} onChange={(level) => level && setEffort(level)} />
      </PopoverContent>
    </Popover>
  );
});
