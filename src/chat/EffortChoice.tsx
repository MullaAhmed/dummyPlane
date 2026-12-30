import { memo, useRef, useState } from "react";
import { ChevronDown, Workflow, Zap } from "lucide-react";
import { switchesOf, useEngineModels, windowsOf, type ModelSwitch } from "@/agents/engineModels";
import { effortLevelsShown, engineEffort, fitEffort } from "@/agents/modelEfforts";
import { ContextWindowRow } from "@/canvas/ContextWindowRow";
import { EffortSlider } from "@/canvas/EffortSlider";
import { canvasMessages } from "@/canvas/messages";
import { SwitchRow } from "@/canvas/SwitchRow";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useMessages } from "@/i18n";
import { useNativeKeyDown } from "@/lib/useNativeKeyDown";
import { useProxyModels } from "@/modelProxy/models";
import { readEffort, type EffortLevel } from "@/mission/router";
import { chatMessages } from "./messages";
import type { ChatActions } from "./shown";
import { useSwitchWords } from "./switchWords";

interface Props {
  model: string;
  effort?: EffortLevel;
  fast?: boolean;
  ultracode?: boolean;
  contextWindow?: string;
  works: boolean;
  setEffort: (effort: EffortLevel) => void;
  setSwitch: ChatActions["setSwitch"];
}

/**
 * How hard the chat's next turns think, beside its model: the button says the level, always one, with a mark for Fast and
 * one for Ultracode while they are on, and opens the Edit panel's slider, which sets the same thing. Under it, those two and
 * the context window, for a model that has them. The Chat view's page draws the same (`src/t3-overrides/.../ComposerModelEffort.tsx`). A chat with none yet is given one as it is shown (`settleEffort`); until
 * then the engine's default stands here.
 */
export const EffortChoice = memo(function EffortChoice({ model, effort: chosen, fast = false, ultracode = false, contextWindow, works, setEffort, setSwitch }: Props) {
  // Read again with the proxy's list and the engine's, which say the levels of their models.
  useProxyModels((state) => state.list);
  useEngineModels((state) => state.models);
  const switches = switchesOf(model).map((name) => ({ name, on: { fast, ultracode }[name] }));
  const windows = windowsOf(model);
  const effort = readEffort(fitEffort(model, chosen ?? engineEffort(model))) ?? engineEffort(model);
  const t = useMessages(chatMessages).field;
  const words = useSwitchWords();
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
        <Button ref={trigger} type="button" size="xs" variant="ghost" data-chat-effort={effort} aria-label={`${t.effort}: ${[names[effort], ...switches.filter(({ on }) => on).map(({ name }) => words[name].name)].join(", ")}`} className="min-w-0 shrink text-dp-text-2">
          <span className="truncate">{names[effort]}</span>
          {switches.map(({ name, on }) => on && <SwitchMark key={name} name={name} />)}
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
        <p className="text-xs leading-4 text-dp-text-2">{works ? t.effortLater : t.effortHint}</p>
        <EffortSlider settled levels={effortLevelsShown(null, model, false)} value={effort} onChange={(level) => level && setEffort(level)} />
        {switches.length + windows.length > 0 && (
          <div className="flex flex-col gap-0.5 border-t border-dp-line pt-2">
            {switches.map(({ name, on }) => (
              <SwitchRow key={name} label={words[name].name} note={words[name].does} checked={on} onCheckedChange={(next) => setSwitch(name, next)} data-model-switch={name} />
            ))}
            {windows.length > 0 && <ContextWindowRow windows={windows} chosen={contextWindow} onPick={(id) => setSwitch("contextWindow", id)} />}
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
});

/** Beside the level, while it is on. */
const SwitchMark = ({ name }: { name: ModelSwitch }) => (name === "fast" ? <Zap aria-hidden data-mark="fast" className="fill-current" /> : <Workflow aria-hidden data-mark="ultracode" />);
