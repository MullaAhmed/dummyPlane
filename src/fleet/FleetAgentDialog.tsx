import { useState } from "react";
import { OptionItem, OptionList } from "@/components/OptionList";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { AGENTS } from "@/agents/catalog";
import { useAgents } from "@/agents/agentsStore";
import { useDefaultAgent } from "@/agents/defaultAgent";
import { useMessages } from "@/i18n";
import type { AgentId } from "@/ipc/pty";
import { AccentButton, QuietButton } from "@/shell/buttons";
import { answerFleetAgent, FLEET_CANDIDATES, useFleetAgent, whyNot } from "./fleetAgent";
import { fleetMessages } from "./messages";

/** "Agent for the Fleet": the CLIs installed and those that are not, each with whether it can carry a Fleet, and why not. */
export function FleetAgentDialog() {
  const asking = useFleetAgent((s) => s.asking !== null);
  return asking ? <Choice /> : null;
}

function Choice() {
  const t = useMessages(fleetMessages).agent;
  const instant = useFleetAgent((s) => s.instant);
  const agents = useAgents((s) => s.agents);
  const installed = (id: AgentId) => agents.some((info) => info.id === id && info.available);
  const usable = (id: AgentId) => installed(id) && whyNot(id) === null;
  const saved = useFleetAgent((s) => s.agent);
  const usableIds = FLEET_CANDIDATES.filter(usable);
  // The default agent: the one set in Settings, or the one launched last where that is the choice.
  const standard = useDefaultAgent((s) => (s.choice === "last" ? s.last : s.choice));
  // The saved choice, else the only CLI that can, else the default agent: with neither a default nor a launch, nothing
  // is ticked before the person chooses.
  const [picked, setPicked] = useState<AgentId | null>(() => [saved, usableIds.length === 1 ? usableIds[0] : null, standard].find((id) => id && usableIds.includes(id)) ?? null);
  const help = (id: AgentId) => {
    const why = whyNot(id);
    if (!installed(id)) return !why ? t.missing : why.kind === "limit" ? t.missingLimit(why.why) : t.missingWhy;
    if (!why) return t.installed;
    return why.kind === "limit" ? t.limit(why.why) : why.kind === "unverified" ? t.unverified : t.notYet;
  };
  return (
    <Dialog open onOpenChange={(open) => !open && answerFleetAgent(null)}>
      <DialogContent showCloseButton={false} instant={instant} className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t.title}</DialogTitle>
          <DialogDescription>{t.description}</DialogDescription>
        </DialogHeader>
        <OptionList<string> label={t.label} value={picked ?? ""} onValueChange={(id) => setPicked(id as AgentId)} className="-mx-2 w-auto">
          {FLEET_CANDIDATES.map((id) => (
            <OptionItem key={id} value={id} label={AGENTS[id].label} help={help(id)} disabled={!usable(id)} />
          ))}
        </OptionList>
        <DialogFooter>
          <QuietButton onClick={() => answerFleetAgent(null)}>{t.cancel}</QuietButton>
          <AccentButton size="lg" disabled={picked === null || !usable(picked)} onClick={() => picked && answerFleetAgent(picked)}>
            {picked === null ? t.pick : t.use(AGENTS[picked].label)}
          </AccentButton>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
