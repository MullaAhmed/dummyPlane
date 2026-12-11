import { Network } from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { fleetNeeds, noFleetCli } from "@/fleet/cliNames";
import { useFleetTypeChoices } from "@/fleetTypes/choice";
import { fleetTypesMessages } from "@/fleetTypes/messages";
import { useMessages } from "@/i18n";
import { IconButton } from "@/shell/buttons";
import { GreyedHint } from "@/shell/GreyedHint";
import { useAgents } from "./agentsStore";
import { agentsMessages } from "./messages";
import { placeFleet } from "./quickActions";

/**
 * "New fleet", in the agents panel's header: a team is started with a Fleet, which plans the work and runs its agents
 * (it took the place of "Compose a group", which only opened terminals side by side). Placed as "New console" is, in
 * the middle of the view. A repo with fleet types lists them first, Generic at the top, as the ＋ menu's Fleet does;
 * with none the click makes the Generic fleet at once. Greyed, with why, while no installed CLI runs a Fleet.
 */
export function NewFleetButton() {
  const t = useMessages(agentsMessages).panel;
  const types = useMessages(fleetTypesMessages);
  const fleetTypes = useFleetTypeChoices();
  const noFleet = useAgents((s) => noFleetCli(s.agents, s.loaded));

  if (noFleet) {
    return (
      <GreyedHint label={fleetNeeds()} side="bottom" className="cursor-not-allowed">
        <IconButton label={t.newFleet} data-new-fleet disabled>
          <Network />
        </IconButton>
      </GreyedHint>
    );
  }
  if (fleetTypes.length === 0) {
    return (
      <IconButton label={t.newFleet} data-new-fleet onClick={() => placeFleet()}>
        <Network />
      </IconButton>
    );
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <IconButton label={t.newFleet} data-new-fleet>
          <Network />
        </IconButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" aria-label={types.picker.list} data-fleet-types className="w-72">
        {/* Generic first: today's Fleet. Each type's line, when it has one, follows its name. */}
        <DropdownMenuItem data-fleet-type-pick="generic" onSelect={() => placeFleet()}>
          <span className="shrink-0">{types.generic.name}</span>
          <span className="min-w-0 truncate text-(length:--text-ui) text-dp-text-2">{types.generic.description}</span>
        </DropdownMenuItem>
        {fleetTypes.map((type) => (
          <DropdownMenuItem key={type.id} data-fleet-type-pick={type.id} onSelect={() => placeFleet(undefined, type.id)}>
            <span className="shrink-0">{type.name}</span>
            <span className="min-w-0 truncate text-(length:--text-ui) text-dp-text-2">{type.description}</span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
