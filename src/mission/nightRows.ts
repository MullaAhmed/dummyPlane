import type { missionMessages } from "./messages";
import type { Mission } from "./mission";
import type { TicketSource } from "./tickets";

/** The night as it was set, a label and its value to each line: on the PC, and in a browser before its go-ahead. `left`: the minutes left, once it runs. */
export function nightRows(mission: Mission, t: typeof missionMessages, left?: number): [string, string][] {
  const n = t.night;
  const away = n.awayValue(mission.budgetMin ?? 0);
  return [
    [n.away, left === undefined ? away : `${away} · ${n.left(left)}`],
    [n.agents, n.agentsValue(mission.maxAgents)],
    [n.tickets, mission.tickets ? sourceText(n, mission.tickets) : "—"],
    [n.permission, t.overnight.permissions[mission.permission ?? "ask"]],
    [n.start, mission.autoLaunch ? t.overnight.starts.auto : t.overnight.starts.wait],
  ];
}

function sourceText(n: (typeof missionMessages)["night"], source: TicketSource): string {
  if (source.kind === "backlog") return n.backlog;
  return source.kind === "linear" ? n.linear(source.team, source.label) : n.github(source.label);
}
