import { useEffect, useRef, useState, type ReactNode } from "react";
import { Eye, Lock, Square, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { HELD } from "@/host/wire";
import { cn } from "@/lib/utils";
import { isAsleep } from "@/nodes/types";
import { createFitScheduler } from "@/nodes/terminal/fitScheduler";
import { StatusPill } from "@/nodes/terminal/StatusPill";
import { Hint } from "@/shell/buttons";
import { followerMessages } from "../messages";
import { go } from "../route";
import { StandMark, useStand } from "../state";
import { createScreen, type NotTyped, type Screen, type ScreenState } from "./xtermScreen";
import type { Held } from "./stream";

const t = followerMessages.terminal;

/** Why nothing is typed, in words; null when it is. */
function heldWords(held: Held): { title: string; why: string } | null {
  switch (held) {
    case HELD.no:
      return null;
    case HELD.viewOnly:
      return t.viewOnly;
    case HELD.starting:
      return t.starting;
    case HELD.question:
      return t.question;
    case HELD.dialog:
      return t.dialog;
    case HELD.noRight:
      return t.noRight;
    case "cut":
      return t.cut;
    case "unknown":
      return t.unknown;
  }
}

/** Those for which the PC is asked something now: they stand out. */
const asks = (held: Held) => held === HELD.question || held === HELD.dialog;

/** A terminal of the PC opened large, over the canvas: watched, and typed into where the PC lets a browser. */
export function TerminalView({ nodeId }: { nodeId: string }) {
  const stand = useStand(nodeId);
  const box = useRef<HTMLDivElement>(null);
  const screen = useRef<Screen | null>(null);
  const [state, setState] = useState<ScreenState | null>(null);
  /** What was not typed, and how often: said again each time. */
  const [lost, setLost] = useState<{ why: NotTyped; times: number } | null>(null);
  const there = stand !== null && stand.threadId === undefined;
  useEffect(() => {
    const host = box.current;
    if (!host || !there) return;
    const mine = createScreen({ nodeId, types: true, onState: setState, onNotTyped: (why) => setLost((was) => ({ why, times: (was?.times ?? 0) + 1 })) });
    screen.current = mine;
    mine.mount(host);
    const layout = () => mine.layout(host.clientWidth, host.clientHeight, 1);
    layout();
    const fit = createFitScheduler(layout);
    const sizes = new ResizeObserver(fit.schedule);
    sizes.observe(host);
    const look = () => mine.attach(document.visibilityState === "visible");
    look();
    document.addEventListener("visibilitychange", look);
    mine.focus();
    return () => {
      document.removeEventListener("visibilitychange", look);
      sizes.disconnect();
      fit.cancel();
      mine.dispose();
      screen.current = null;
    };
  }, [nodeId, there]);
  const held = state?.held ?? "unknown";
  // Typed again: what was said of a key before is over.
  useEffect(() => setLost(null), [held]);
  const words = heldWords(held);
  const agent = stand?.payload?.agent;
  const note = !there ? t.gone : state?.shows === "ended" ? t.ended : !state || state.shows === "waiting" ? t.waiting : state.small ? t.smallLarge : null;
  return (
    <section aria-label={t.of(stand?.name ?? "")} data-terminal={nodeId} className="absolute inset-0 z-10 px-3 pt-16 pb-3">
      <div className="flex h-full flex-col overflow-hidden rounded-xl border border-dp-line">
        <header data-node-chrome="" className="flex h-11 shrink-0 items-center gap-2 border-b border-dp-line bg-dp-terminal-head pr-2 pl-3 text-(length:--text-ui) text-dp-text">
          {stand && <StandMark stand={stand} />}
          <h2 className="min-w-0 shrink-0 truncate font-medium">{stand?.name}</h2>
          <span className="min-w-0 truncate text-dp-text-2">{stand?.work}</span>
          <div className="ml-auto flex shrink-0 items-center gap-1.5">
            {stand && <StatusPill status={stand.status} activity={stand.activity} report={stand.payload?.lastReport?.status} asleep={isAsleep(stand.payload)} shell={agent === "shell"} word={stand.pill} />}
            {held === HELD.no && agent !== "shell" && (
              <Button variant="ghost" size="sm" onClick={() => { screen.current?.interrupt(); screen.current?.focus(); }} className="gap-1.5 text-dp-text-2">
                <Square />
                {t.interrupt}
              </Button>
            )}
            <Hint label={t.close} side="bottom">
              <Button variant="ghost" size="icon-sm" aria-label={t.close} onClick={() => go({})} className="text-dp-text-2">
                <X />
              </Button>
            </Hint>
          </div>
        </header>
        <div data-terminal-body="" className="relative min-h-0 flex-1 p-3">
          <div ref={box} className={cn("relative h-full", note && "opacity-0")} />
          {note && <p role="status" className="pointer-events-none absolute inset-0 grid place-items-center p-6 text-center text-(length:--text-ui) text-dp-text">{note}</p>}
        </div>
        {there && !note && (words || lost) && (
          <Foot asks={asks(held)} icon={asks(held) || held === "cut" ? <Lock /> : <Eye />}>
            {words && (
              <p>
                <span className="font-medium">{words.why ? `${words.title}:` : words.title}</span> <span className="text-dp-text-2">{words.why}</span>
              </p>
            )}
            {lost && (lost.why !== "held" || words) && (
              // A new element each time, so that it is read out again.
              <p key={lost.times} role="alert" className="font-medium">
                {t.lost[lost.why]}
              </p>
            )}
          </Foot>
        )}
      </div>
    </section>
  );
}

function Foot({ asks, icon, children }: { asks: boolean; icon: ReactNode; children: ReactNode }) {
  return (
    <footer role="status" className={cn("flex shrink-0 items-start gap-2 border-t bg-dp-terminal-head px-3 py-2 text-(length:--text-ui) leading-5 text-dp-text [&>svg]:mt-0.5 [&>svg]:size-4 [&>svg]:shrink-0", asks ? "border-dp-wait [&>svg]:text-dp-wait" : "border-dp-line [&>svg]:text-dp-text-2")}>
      {icon}
      <div className="min-w-0">{children}</div>
    </footer>
  );
}
