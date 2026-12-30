import { memo, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import { listedAs, runsLabel } from "@/agents/engineModels";
import { Button } from "@/components/ui/button";
import { useMessages } from "@/i18n";
import { useNativeKeyDown } from "@/lib/useNativeKeyDown";
import { useModelList } from "@/modelProxy/modelList";
import { chatMessages } from "./messages";
import { ModelMenu } from "./ModelMenu";

/** The model of the chat's next turns, under its field. */
export const ModelChoice = memo(function ModelChoice({ model, works, setModel }: { model: string; works: boolean; setModel: (model: string) => void }) {
  const t = useMessages(chatMessages).field;
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  // On the canvas no key of a chat climbs past it, the menu's own opening keys included: they are heard here.
  useNativeKeyDown(trigger, (event) => {
    if (event.key !== "Enter" && event.key !== " " && event.key !== "ArrowDown") return;
    event.preventDefault();
    setOpen(true);
  });
  // The one it had when the card opened stays on the list once another is picked: there is a way back to it.
  const [had] = useState(model);
  const list = useModelList(model, had);
  // After the list is read: it is what says which model an alias runs.
  const [value, label] = [listedAs(model), runsLabel(model)];
  return (
    <ModelMenu value={value} list={list} heading={works ? t.modelLater : t.modelHint} onPick={(picked) => picked !== value && setModel(picked)} open={open} onOpenChange={setOpen} side="top">
      <Button ref={trigger} type="button" size="xs" variant="ghost" aria-label={`${t.model}: ${label}`} className="min-w-0 shrink text-dp-text-2">
        <span className="truncate">{label}</span>
        <ChevronDown aria-hidden />
      </Button>
    </ModelMenu>
  );
});
