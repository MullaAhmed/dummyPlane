import type { FleetType } from "@/fleetTypes/types";
import type { Command } from "../command";
import { fleetTypeCommands } from "./agents";
import { linkFleetCommands } from "./current";

/**
 * The registry's commands with a line per fleet type of the repo beside each way of making a fleet by hand: "Fleet: <type>"
 * right after "Fleet", "Link a fleet: <type>" right after "Link a fleet". The plain ones stay Generic's. With no type, the
 * commands as they are: the same array.
 */
export function withFleetTypes(commands: readonly Command[], types: readonly FleetType[]): readonly Command[] {
  if (types.length === 0) return commands;
  const fleet = fleetTypeCommands(types);
  const link = linkFleetCommands(types);
  return commands.flatMap((command) => (command.id === "agent.fleet" ? [command, ...fleet] : command.id === "group.linkFleet" ? [command, ...link] : [command]));
}
