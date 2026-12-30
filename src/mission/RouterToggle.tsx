import { useId } from "react";
import { Route } from "lucide-react";
import { AGENTS } from "@/agents/catalog";
import { messages, useMessages } from "@/i18n";
import type { AgentId } from "@/ipc/pty";
import { cn } from "@/lib/utils";
import { DropdownMenuItem, DropdownMenuSeparator } from "@/components/ui/dropdown-menu";
import { HintedButton } from "@/shell/buttons";
import { missionMessages } from "./messages";
import { followRouter, routerInert, setRouter, useRouterFollow, useRouterOn } from "./routerState";

/**
 * Why a terminal's switch has nothing to route (`routerInert`), in plain words; undefined while it acts. The words of
 * its hint and its menu entry's title.
 */
export function routerInertText(payload: { agent: AgentId; role?: string }): string | undefined {
  const t = messages(missionMessages);
  const why = routerInert(payload);
  if (why === "manager") return t.routerInert.manager;
  if (why === "agent") return t.routerInert.agent(payload.agent === "shell" || payload.agent === "custom" ? t.routerInertWho[payload.agent] : AGENTS[payload.agent].label);
  return undefined;
}

/** The foot's switch: Link's size and quiet ink, a word beside the icon. */
const FOOT_SWITCH = "text-[length:inherit] font-normal text-dp-text-2 hover:text-dp-text";

/**
 * A terminal's switch in its foot, beside Link (`AgentFoot`), where the user links the agent and so decides who it
 * works with: the route icon and "Router", as quiet as Link while off, in the accent's tint while on. Its name stays
 * "Model router" (it holds the visible word) and its state is `aria-pressed`'s. "Follow" is in the ⋯ menu
 * (`RouterFollowItem`). `inert`, the reason it has nothing to route (`routerInertText`), shows it greyed out, off and
 * unwritten, with that reason as its hint and its description. A Fleet's switch is its mission panel's labelled row
 * (`MissionPanel`) alone: never its header, its ⋯ menu, nor a second copy in its Edit panel (audit 3 D-3). A terminal's is
 * in its Edit panel too (`RouterRow`), which is what the Chat view shows of it.
 */
export function FootRouterToggle({ nodeId, inert }: { nodeId: string; inert?: string }) {
  return inert ? <InertFootRouterToggle reason={inert} /> : <ActiveFootRouterToggle nodeId={nodeId} />;
}

function ActiveFootRouterToggle({ nodeId }: { nodeId: string }) {
  const t = useMessages(missionMessages);
  const on = useRouterOn(nodeId);
  return (
    <HintedButton
      hint={t.routerHint}
      hintSide="top"
      variant="ghost"
      size="xs"
      aria-label={t.routerSwitch}
      aria-pressed={on}
      data-router={on ? "on" : "off"}
      data-foot-router
      onClick={() => setRouter(nodeId, !on)}
      className={cn(FOOT_SWITCH, on && "bg-dp-accent-soft text-dp-accent-ink hover:bg-dp-accent-soft hover:text-dp-accent-ink")}
    >
      <Route aria-hidden />
      {t.routerShort}
    </HintedButton>
  );
}

function InertFootRouterToggle({ reason }: { reason: string }) {
  const t = useMessages(missionMessages);
  const noteId = useId();
  return (
    <>
      <HintedButton
        hint={reason}
        hintSide="top"
        variant="ghost"
        size="xs"
        aria-label={t.routerSwitch}
        aria-pressed={false}
        aria-disabled
        aria-describedby={noteId}
        data-router="off"
        data-foot-router
        onClick={(event) => event.preventDefault()}
        className={cn(FOOT_SWITCH, "cursor-not-allowed text-dp-text-3 hover:bg-transparent hover:text-dp-text-3 active:scale-100")}
      >
        <Route aria-hidden />
        {t.routerShort}
      </HintedButton>
      <span id={noteId} hidden>
        {reason}
      </span>
    </>
  );
}

/**
 * "Follow Settings" (or "Follow the switch above") in a terminal's "⋯" menu, while its own switch is set: the way back
 * to following, which unsets it. The switch itself is in its foot, once: the menu has no second one. Nothing while it
 * follows (no row, no separator). The Fleet's is a link beside its panel's row.
 */
export function RouterFollowItem({ nodeId }: { nodeId: string }) {
  const t = useMessages(missionMessages);
  const follow = useRouterFollow(nodeId);
  if (!follow) return null;
  return (
    <>
      <DropdownMenuSeparator />
      <DropdownMenuItem onSelect={() => followRouter(nodeId)}>{t.routerFollowRow[follow]}</DropdownMenuItem>
    </>
  );
}
