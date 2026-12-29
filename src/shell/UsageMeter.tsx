import { useLayoutEffect, useRef } from "react";
import { AGENTS } from "@/agents/catalog";
import { useMessages } from "@/i18n";
import { useNow } from "@/lib/useNow";
import { LimitBar } from "@/usage/LimitBar";
import { usageMessages } from "@/usage/messages";
import { barPlans, usePlans, type Plan, type PlanWindow } from "@/usage/plans";
import { currentLimit } from "@/usage/usage";
import { openUsage, useUsageTabOnScreen } from "@/usagePage/usagePageStore";
import { HintedButton } from "./buttons";
import { shellMessages } from "./messages";

/** The CLI whose plan the figures after it are of. */
function Source({ cli }: { cli: Plan["cli"] }) {
  return <span className="group-data-[room=least]/usage:sr-only">{cli === "claude" ? <span className="text-dp-text-3">{AGENTS.claude.label}</span> : <span className="text-dp-text-3">{AGENTS.codex.label}</span>}</span>;
}

function Figure({ window, usedPercent }: { window: PlanWindow; usedPercent: number }) {
  const { short } = useMessages(usageMessages);
  const { percent } = useMessages(shellMessages);
  return (
    <span data-figure={window.key} className="flex items-center gap-1">
      <span>
        <span className="group-data-[room=least]/usage:sr-only">{short(window)} </span>
        {percent(Math.round(usedPercent))}
      </span>
      <LimitBar usedPercent={usedPercent} className="h-1 w-8" />
    </span>
  );
}

/**
 * How much the bar has room for: every figure ("all"), the one nearest its limit ("one"), its percentage alone ("least").
 * Written on the button itself (`data-room`) before the frame is painted, each time the bar's parts change size: the most is
 * tried first, so a wider bar gives it back.
 */
function useRoom(figures: string) {
  const button = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    const own = button.current;
    if (!own) return;
    const measure = () => {
      for (const room of ["all", "one", "least"]) {
        own.dataset.room = room;
        // What gives way before it takes nearly all of a shortage, never quite: a pixel or two is no lack of room.
        if (own.scrollWidth <= own.clientWidth + 2) return;
      }
    };
    measure();
    const bar = own.closest("[data-title-columns]");
    if (!bar || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    for (const part of [bar, ...bar.children]) observer.observe(part);
    return () => observer.disconnect();
  }, [figures]);
  return button;
}

/**
 * The title bar's usage: how much of each plan is used, by chats and terminals alike, and the way to the Usage page. A bar
 * with no room for all of it shows the figure nearest its limit alone, whose it is and of what (the hint says so at every
 * width). Nothing known yet: its name, quiet, so the page has a way in and the bar no hole.
 */
export function UsageMeter() {
  const t = useMessages(shellMessages).usage;
  const { short } = useMessages(usageMessages);
  const plans = barPlans(usePlans());
  const now = useNow(60_000);
  const here = useUsageTabOnScreen();
  const figures = plans.flatMap((plan) => plan.windows.map((window) => ({ id: `${plan.id} ${window.key}`, plan, window, usedPercent: currentLimit(window.limit, now).usedPercent })));
  const nearest = figures.reduce<(typeof figures)[number] | null>((most, one) => (most && most.usedPercent >= one.usedPercent ? most : one), null);
  const button = useRoom(figures.map((one) => `${one.id} ${Math.round(one.usedPercent)}`).join());
  return (
    <HintedButton
      ref={button}
      hint={nearest ? t.nearest(AGENTS[nearest.plan.cli].label, short(nearest.window), Math.round(nearest.usedPercent)) : t.hintNone}
      variant="ghost"
      size="xs"
      data-usage
      aria-current={here ? "page" : undefined}
      onClick={openUsage}
      // Last to give way in a bar too narrow for it (TitleBar): the count beside it stays whole.
      className="group/usage min-w-0 shrink justify-start gap-2 overflow-hidden rounded-md px-1.5 font-mono font-normal tabular-nums text-dp-text-2 hover:text-dp-text"
    >
      {nearest ? (
        <>
          <span className="sr-only">{t.used}</span>
          <span data-every className="hidden items-center gap-2 group-data-[room=all]/usage:flex">
            {plans.map((plan) => (
              <span key={plan.id} data-plan={plan.cli} className="flex items-center gap-2">
                <Source cli={plan.cli} />
                {figures.map((one) => one.plan === plan && <Figure key={one.id} window={one.window} usedPercent={one.usedPercent} />)}
              </span>
            ))}
          </span>
          <span data-nearest className="flex items-center gap-2 group-data-[room=all]/usage:hidden">
            <Source cli={nearest.plan.cli} />
            <Figure window={nearest.window} usedPercent={nearest.usedPercent} />
          </span>
        </>
      ) : (
        <span className="font-sans">{t.name}</span>
      )}
    </HintedButton>
  );
}
