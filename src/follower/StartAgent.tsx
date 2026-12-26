import { Plus, X } from "lucide-react";
import { AGENTS } from "@/agents/catalog";
import { AgentMark } from "@/agents/marks/AgentMark";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Hint } from "@/shell/buttons";
import { forgetActOn, launch, notDone, useActOn } from "./acts";
import type { Cli } from "./actWire";
import { showNode } from "./AgentsList";
import type { Place } from "./doc";
import { followerMessages } from "./messages";
import { useRoute } from "./route";

const t = followerMessages.launch;

/** Starts an agent on the canvas looked at. The PC says how it runs: here one picks which, and is taken to it. */
export function StartAgent({ place }: { place: Place }) {
  const canvasId = useRoute((route) => route.canvasId);
  const last = useActOn(null);
  const canvas = place.tabs.find((tab) => tab.id === canvasId);
  if (!canvas) return null;
  const clis = place.clis ?? [];
  const under = last !== undefined && last.now.state !== "done" && notDone(last) === null;
  const start = (agent: Cli) =>
    void launch({ canvasId: canvas.id, agent }).then((made) => {
      if (made) showNode(canvas.id, made);
    });
  return (
    <DropdownMenu>
      <Hint label={t.title} side="bottom">
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon-sm" aria-label={t.title} disabled={under} className="rounded-full text-dp-text-2">
            <Plus aria-hidden />
          </Button>
        </DropdownMenuTrigger>
      </Hint>
      <DropdownMenuContent align="end" sideOffset={12} className="w-60">
        <DropdownMenuLabel className="text-xs font-normal text-dp-text-2">{clis.length > 0 ? t.on(canvas.name) : t.none}</DropdownMenuLabel>
        {clis.map((agent) => (
          <DropdownMenuItem key={agent} onSelect={() => start(agent)}>
            <AgentMark agent={agent} className="size-4" />
            {AGENTS[agent].label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** How the last start goes, under the bar: it has no card yet to say it on. */
export function LaunchLine() {
  const last = useActOn(null);
  if (!last || last.now.state === "done") return null;
  const why = notDone(last);
  const words = why ?? (last.now.state === "waiting" ? followerMessages.act.waiting : last.now.state === "away" ? followerMessages.act.cut : t.starting);
  return (
    <div role="status" className="dp-float dp-glass-strong pointer-events-auto mt-2 ml-auto flex w-fit max-w-96 items-start gap-2 rounded-lg px-3 py-2 text-(length:--text-ui) leading-5">
      <span className="min-w-0 break-words">{words}</span>
      {why && (
        <Button variant="ghost" size="icon-xs" aria-label={t.dismiss} onClick={() => forgetActOn(null)} className="shrink-0 text-dp-text-2">
          <X />
        </Button>
      )}
    </div>
  );
}
