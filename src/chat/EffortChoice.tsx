import { memo, useRef, useState } from "react";
import { ChevronDown, Workflow, Zap } from "lucide-react";
import { switchesOf, switchOn, useEngineModels, windowsOf, type ModelSwitch } from "@/agents/engineModels";
import { effortLevelsShown, engineEffort, fitEffort } from "@/agents/modelEfforts";
import { ContextWindowRow } from "@/canvas/ContextWindowRow";
import { EffortSlider } from "@/canvas/EffortSlider";
import { canvasMessages } from "@/canvas/messages";
import { SwitchRow } from "@/canvas/SwitchRow";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useMessages } from "@/i18n";
import { useNativeKeyDown } from "@/lib/useNativeKeyDown";
import { cn } from "@/lib/utils";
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
  thinking?: boolean;
  contextWindow?: string;
  works: boolean;
  setEffort: (effort: EffortLevel) => void;
  setSwitch: ChatActions["setSwitch"];
}

/**
 * How hard the chat's next turns think, beside its model: the button says the level, always one, with a mark for Fast and
 * one for Ultracode while they are on, and opens the Edit panel's slider, which sets the same thing. Under it, those two and
 * the context window, for a model that has them. The Chat view's page draws the same (`src/t3-overrides/.../ComposerModelEffort.tsx`). A chat with none yet is given one as it is shown (`settleEffort`); until
 * then the engine's default stands here. A model that takes no level but may think or not (Haiku 4.5) has that one switch in
 * the slider's place, and the button says it; one with nothing to choose has no button.
 */
export const EffortChoice = memo(function EffortChoice({ fast, ultracode, thinking, ...props }: Props) {
  // Read again with the proxy's list and the engine's, which say the levels of their models.
  useProxyModels((state) => state.list);
  useEngineModels((state) => state.models);
  const switches = switchesOf(props.model).map((name) => ({ name, on: switchOn(name, { fast, ultracode, thinking }[name]) }));
  const levels = effortLevelsShown(null, props.model, false);
  // Drawn only with something to choose: its button hears its own keys from the moment it is there (`useNativeKeyDown`).
  return levels.length + switches.length > 0 ? <EffortMenu {...props} levels={levels} switches={switches} /> : null;
});

type MenuProps = Omit<Props, ModelSwitch> & { levels: readonly EffortLevel[]; switches: readonly { name: ModelSwitch; on: boolean }[] };

function EffortMenu({ model, effort: chosen, contextWindow, works, setEffort, setSwitch, levels, switches }: MenuProps) {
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
  const thinks = levels.length === 0 && switches.some(({ name, on }) => name === "thinking" && on);
  const said = levels.length > 0 ? names[effort] : thinks ? words.thinking.name : words.thinking.off;
  // Only while on, and never what the button says already.
  const marked = switches.filter(({ name, on }) => on && name !== "thinking");
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button ref={trigger} type="button" size="xs" variant="ghost" data-chat-effort={levels.length > 0 ? effort : ""} aria-label={levels.length > 0 ? `${t.effort}: ${[said, ...marked.map(({ name }) => words[name].name)].join(", ")}` : said} className="min-w-0 shrink text-dp-text-2">
          <span className="truncate">{said}</span>
          {marked.map(({ name }) => (
            <SwitchMark key={name} name={name} />
          ))}
          <ChevronDown aria-hidden />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        side="top"
        sideOffset={6}
        aria-label={levels.length > 0 ? t.effort : words.thinking.name}
        className="flex w-72 flex-col gap-1.5"
        // The thumb first: the arrows move it at once; with none, the switch.
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          (event.currentTarget as HTMLElement).querySelector<HTMLElement>("[role=slider], [role=switch]")?.focus();
        }}
      >
        <p className="text-xs leading-4 text-dp-text-2">{levels.length > 0 ? (works ? t.effortLater : t.effortHint) : works ? t.modelLater : t.modelHint}</p>
        {levels.length > 0 && <EffortSlider settled levels={levels} value={effort} onChange={(level) => level && setEffort(level)} />}
        {switches.length + windows.length > 0 && (
          <div className={cn("flex flex-col gap-0.5", levels.length > 0 && "border-t border-dp-line pt-2")}>
            {switches.map(({ name, on }) => (
              <SwitchRow key={name} label={words[name].name} note={words[name].does} checked={on} onCheckedChange={(next) => setSwitch(name, next)} data-model-switch={name} />
            ))}
            {windows.length > 0 && <ContextWindowRow windows={windows} chosen={contextWindow} onPick={(id) => setSwitch("contextWindow", id)} />}
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}

/** Beside the level, while it is on. */
const SwitchMark = ({ name }: { name: ModelSwitch }) => (name === "fast" ? <Zap aria-hidden data-mark="fast" className="fill-current" /> : <Workflow aria-hidden data-mark="ultracode" />);
