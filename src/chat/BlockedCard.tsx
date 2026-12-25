import { OctagonPause } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useMessages } from "@/i18n";
import { Markdown } from "@/openui/plainParts";
import { AskCard } from "./AskCard";
import type { BlockedReport } from "./blocked";
import { chatMessages } from "./messages";

/**
 * Why an agent is amber when the engine asks nothing: it reported that it is blocked, and it goes on only when someone
 * answers. Its report whole, who heard it, and the way to the message field, which is where it is answered.
 */
export function BlockedCard({ blocked, write }: { blocked: BlockedReport; write: () => void }) {
  const t = useMessages(chatMessages).blocked;
  return (
    <AskCard kind="blocked" icon={OctagonPause} title={t.title} more={0}>
      {/* It scrolls when long, so it takes the keyboard; sooner in a low card (`cqh`: the chat's height), whose field and button stay in sight. */}
      <div
        data-blocked-why=""
        tabIndex={0}
        role="region"
        aria-label={t.why}
        className="max-h-[max(2.5rem,min(14rem,45cqh,100cqh-11.5rem))] min-w-0 overflow-y-auto rounded-md outline-none select-text focus-visible:ring-2 focus-visible:ring-dp-accent/70"
      >
        <Markdown reading text={blocked.summary} />
      </div>
      {/* Live before the chat is the active node (canvas/liveControls.ts): the first press puts the keyboard in the field. */}
      <div data-node-chrome="" className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
        <Button type="button" size="sm" data-write-answer="" onClick={write}>
          {t.write}
        </Button>
        <p className="min-w-0 flex-1 basis-48 text-xs leading-4 text-pretty text-dp-text-2">{blocked.to ? t.told(blocked.to) : t.how}</p>
      </div>
    </AskCard>
  );
}
