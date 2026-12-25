import { useEffect } from "react";
import { agentsStore, useAgents } from "@/agents/agentsStore";
import { AGENTS } from "@/agents/catalog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { FLEET_CANDIDATES, fleetAgent, setFleetAgent, useFleetAgent, whyNot } from "@/fleet/fleetAgent";
import { fleetMessages } from "@/fleet/messages";
import { useMessages } from "@/i18n";
import type { AgentId } from "@/ipc/pty";
import { settingsMessages } from "../messages";
import { InlinePick, SettingRow } from "../parts";

/**
 * The CLI the Fleet runs on, in Settings > Fleet types: a list to choose from, as the Default agent's is (the Settings
 * audit of 2026-12-11, DS-03, NAV-06, STATE-01). It was a word beside a "Change…" button, in the Agents section, that
 * opened a dialog with nothing picked while the row said "Claude": the list shows the CLI in use as its value, and a
 * CLI that cannot carry a Fleet stays listed, greyed by its ink, saying why in a few words (the question asked before
 * a first Fleet, `FleetAgentDialog`, keeps the whole reason).
 */
export function FleetAgentRow({ inline = false }: { inline?: boolean }) {
  const s = useMessages(settingsMessages);
  const t = useMessages(fleetMessages).agent;
  const agents = useAgents((state) => state.agents);
  const known = useAgents((state) => state.loaded);
  // The CLI in use: the choice, else the first installed one that can carry a Fleet (`fleetAgent`).
  const current = useFleetAgent(() => fleetAgent());
  // Which CLIs are on this PC greys the others: looked for once, if nothing has yet (nothing is greyed before it knows).
  useEffect(() => {
    if (!agentsStore.getState().loaded) void agentsStore.getState().load().catch(() => undefined);
  }, []);
  const installed = (id: AgentId) => !known || agents.some((info) => info.id === id && info.available);
  // `inline`: in one line beside the section's tabs, its name saying what it is, its hint for a screen reader.
  const Row = inline ? InlinePick : SettingRow;
  return (
    <Row
      data-fleet-agent=""
      label={inline ? s.fleetAgentInline : s.fleetAgent}
      hint={s.hints.fleetAgent}
      control={({ id, describedBy }) => (
        <Select value={current} onValueChange={(next) => void setFleetAgent(next as AgentId)}>
          <SelectTrigger id={id} size="sm" aria-describedby={describedBy} className={inline ? "w-40" : "w-56"}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {FLEET_CANDIDATES.map((candidate) => {
              const why = !installed(candidate) ? t.missing : whyNot(candidate) ? t.cannotYet : null;
              return (
                <SelectItem key={candidate} value={candidate} disabled={why !== null} className="data-disabled:text-dp-text-3 data-disabled:opacity-100">
                  {AGENTS[candidate].label}
                  {why && <span className="ml-2 text-xs"> · {why}</span>}
                </SelectItem>
              );
            })}
          </SelectContent>
        </Select>
      )}
    />
  );
}
