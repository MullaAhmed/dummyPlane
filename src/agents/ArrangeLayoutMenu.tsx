import { useState } from "react";
import { useArrangeLayout } from "@/app/arrangeLayoutSetting";
import { useUiRequest } from "@/commands/uiRequests";
import { DropdownMenuRadioGroup, DropdownMenuRadioItem } from "@/components/ui/dropdown-menu";
import { useMessages } from "@/i18n";
import { shellMessages } from "@/shell/messages";
import { arrangeAs, type ArrangeTarget } from "./arrangeAs";
import { ARRANGE_LAYOUTS, type ArrangeLayout } from "./arrangeLayout";
import { layoutShown } from "./groupLayoutNow";
import { agentsMessages } from "./messages";
import { POINT_MENU_ROW, PointMenu } from "./PointMenu";
import type { Point } from "./terminals";

interface Asked {
  workspaceId: string;
  target: ArrangeTarget;
  at: Point;
}

/**
 * The list of layouts a "Choose a layout" offers (the palette's Choose a layout and Choose a group layout): the seven of the
 * Settings, the one its target stands in ticked and under the keyboard (./groupLayoutNow.ts: the saved one for the
 * canvas or a selection; a group's own, none for a group that keeps none), at the point asked for. The rings' Arrange wedges offer the same
 * seven as an arc of their own (src/radial/petals.ts), the saved one marked, and a pick there arranges as one here does:
 * picked for the whole canvas, the layout becomes the setting too; for a group or a selection, it is used once. Up and Down move, Enter or a click
 * picks and arranges (./arrangeAs.ts), Escape closes and moves nothing. It is a PointMenu, like "Start another agent" (./OtherAgentMenu.tsx).
 */
export function ArrangeLayoutMenu() {
  const t = useMessages(shellMessages).settings;
  const label = useMessages(agentsMessages).arrangeMenu.label;
  const saved = useArrangeLayout();
  const [asked, setAsked] = useState<Asked | null>(null);

  useUiRequest("arrangeMenu", (request) => {
    setAsked({ workspaceId: request.workspaceId, target: request.target, at: request.at });
    return true;
  });

  // Read as it opens: the group's layout, not the canvas's setting.
  const ticked = asked ? layoutShown(asked.workspaceId, asked.target, saved).layout : saved;

  const pick = (layout: ArrangeLayout) => {
    setAsked(null);
    if (asked) arrangeAs(asked.workspaceId, asked.target, layout);
  };

  return (
    <PointMenu at={asked?.at ?? null} label={label} onClose={() => setAsked(null)} className="w-44 p-1" anchorProps={{ "data-arrange-anchor": "" }}>
      <DropdownMenuRadioGroup value={ticked ?? ""}>
        {ARRANGE_LAYOUTS.map((layout) => (
          <DropdownMenuRadioItem key={layout} value={layout} className={POINT_MENU_ROW} onSelect={() => pick(layout)}>
            {t.arrangeLayouts[layout]}
          </DropdownMenuRadioItem>
        ))}
      </DropdownMenuRadioGroup>
    </PointMenu>
  );
}
