import { SwitchRow } from "@/canvas/SwitchRow";
import { keepCanvasFocus } from "@/canvas/PanelAction";
import { Button } from "@/components/ui/button";
import { useMessages } from "@/i18n";
import { missionMessages } from "./messages";
import { followRouter, setRouter, useRouterFollow, useRouterOn } from "./routerState";

/**
 * A terminal's model router in its Edit panel, which the Chat view shows beside a chat: the switch of its card's foot
 * (`FootRouterToggle`), greyed with the foot's reason where there is nothing to route (`routerInertText`). While it is
 * set, "Follow" unsets it, as in the card's "⋯".
 */
export function RouterRow({ nodeId, inert }: { nodeId: string; inert?: string }) {
  const t = useMessages(missionMessages);
  const on = useRouterOn(nodeId);
  const follow = useRouterFollow(nodeId);
  return (
    <div className="flex flex-col items-start gap-0.5">
      <div className="self-stretch">
        <SwitchRow label={t.routerSwitch} note={inert ?? t.routerPicks} checked={!inert && on} disabled={inert !== undefined} onCheckedChange={(next) => setRouter(nodeId, next)} data-router-row="" />
      </div>
      {!inert && follow && (
        <Button type="button" variant="ghost" size="xs" onMouseDown={keepCanvasFocus} onClick={() => followRouter(nodeId)} className="-ml-2 font-normal text-dp-text-2">
          {t.routerFollow[follow]}
        </Button>
      )}
    </div>
  );
}
