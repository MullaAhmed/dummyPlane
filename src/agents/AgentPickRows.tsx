import { DropdownMenuRadioGroup, DropdownMenuRadioItem } from "@/components/ui/dropdown-menu";
import { useMessages } from "@/i18n";
import type { AgentId } from "@/ipc/pty";
import { AGENTS, DELETES_NOT_BLOCKED } from "./catalog";
import { agentsMessages } from "./messages";
import { NotGuardedTag } from "./NotGuardedTag";
import { POINT_MENU_ROW } from "./PointMenu";

/**
 * The rows of an agent list that opens at a point (the "Other agent…" list, the "Add an agent" list of a group), in a
 * PointMenu: one radio row per agent, `selected` (the default agent) ticked. A pick, by click or Enter, calls `onPick`.
 */
export function AgentPickRows({ ids, selected, onPick }: { ids: readonly AgentId[]; selected: AgentId; onPick: (agent: AgentId) => void }) {
  const text = useMessages(agentsMessages);
  return (
    <DropdownMenuRadioGroup value={selected}>
      {ids.map((id) => {
        const meta = AGENTS[id];
        return (
          <DropdownMenuRadioItem
            key={id}
            value={id}
            data-agent-pick={id}
            aria-description={DELETES_NOT_BLOCKED.has(id) ? text.agentMenu.deletesNotBlocked : undefined}
            className={POINT_MENU_ROW}
            onSelect={() => onPick(id)}
          >
            <meta.Icon className="size-4" />
            <span className="min-w-0 flex-1">
              <span className="block truncate">{meta.label}</span>
            </span>
            {/* The warning is a tag at the row's right, so no row grows a second line. */}
            {DELETES_NOT_BLOCKED.has(id) && <NotGuardedTag id={id} />}
          </DropdownMenuRadioItem>
        );
      })}
    </DropdownMenuRadioGroup>
  );
}
