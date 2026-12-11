import { useId } from "react";
import { isAgentCli } from "@/agents/capabilities";
import { HOVERED_BOX, QUIET_BOX } from "@/canvas/ExtensionList";
import { keepCanvasFocus } from "@/canvas/PanelAction";
import { Checkbox } from "@/components/ui/checkbox";
import { useMessages } from "@/i18n";
import { cn } from "@/lib/utils";
import type { TerminalPayload } from "@/nodes/types";
import { nodesStore } from "@/store/nodes";
import { DECIDER_MODEL } from "./decider";
import { autonomyMessages } from "./messages";

/**
 * Whether an agent's Edit tab offers the switch: an agent's CLI (no plain shell nor command), neither the Decider
 * itself nor a mission's Manager, which its Fleet answers for.
 */
export const offersAutonomy = (payload: TerminalPayload): boolean => isAgentCli(payload.agent) && !payload.decider && !payload.role;

/** The user's switch, and theirs alone: no tool sets it. Applied at once, as nothing of it is passed at launch. */
export function switchAutonomy(nodeId: string, on: boolean) {
  nodesStore.getState().update(nodeId, { autonomous: on ? true : undefined });
}

/**
 * The Edit tab's "Autonomous" row, among what applies at once (its name, Remote Control): its box, and under it what
 * it means. The row is two cells of the panel's grid, as each of its rows.
 */
export function AutonomousRow({ nodeId, on }: { nodeId: string; on: boolean }) {
  const t = useMessages(autonomyMessages).row;
  const id = useId();
  return (
    <>
      <label htmlFor={id} className="truncate text-xs leading-7 text-dp-text-2">
        {t.label}
      </label>
      <div className="grid min-w-0 grid-cols-1 gap-1">
        <div className="group/row flex min-h-7 min-w-0 items-center">
          <Checkbox
            id={id}
            data-autonomous
            aria-label={t.label}
            aria-describedby={`${id}-note`}
            checked={on}
            onCheckedChange={(checked) => switchAutonomy(nodeId, checked === true)}
            onMouseDown={keepCanvasFocus}
            className={cn(QUIET_BOX, HOVERED_BOX)}
          />
        </div>
        <p id={`${id}-note`} className="text-xs leading-4 text-dp-text-3">
          {t.note(DECIDER_MODEL.label)}
        </p>
      </div>
    </>
  );
}
