import { paletteAgents } from "@/agents/capabilities";
import { launchOrder } from "@/agents/catalog";
import type { FleetType } from "@/fleetTypes/types";
import type { AgentInfo } from "@/ipc/pty";
import type { Command } from "../command";
import { fleetTypeCommands } from "./agents";
import { linkFleetCommands } from "./current";

/**
 * The registry's commands with a line per fleet type of the repo beside each way of making a fleet by hand: "Fleet: <type>"
 * right after "Fleet", "Link a Fleet: <type>" right after "Link a Fleet". The plain ones stay Generic's. With no type, the
 * commands as they are: the same array.
 */
export function withFleetTypes(commands: readonly Command[], types: readonly FleetType[]): readonly Command[] {
  if (types.length === 0) return commands;
  const fleet = fleetTypeCommands(types);
  const link = linkFleetCommands(types);
  return commands.flatMap((command) => (command.id === "agent.fleet" ? [command, ...fleet] : command.id === "group.linkFleet" ? [command, ...link] : [command]));
}

/**
 * The "Launch …" lines in the order of the launch lists (`launchOrder`): the Default agent, the other installed CLIs by
 * name, those not installed by name, then Ollama and the Shell. They keep the slots they had in the registry; only the
 * agents move among them.
 */
export function withLaunchOrder(commands: readonly Command[], agents: readonly AgentInfo[]): readonly Command[] {
  const launch = (id: string) => id.startsWith("agent.launch.");
  const byId = new Map(commands.filter((command) => launch(command.id)).map((command) => [command.id, command]));
  const order = launchOrder(agents, paletteAgents())
    .map((agent) => byId.get(`agent.launch.${agent}`))
    .filter((command): command is Command => command !== undefined);
  let next = 0;
  return commands.map((command) => (launch(command.id) ? (order[next++] ?? command) : command));
}
