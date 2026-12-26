import { useEffect } from "react";
import { Network } from "lucide-react";
import { showCanvas } from "@/agentPresets/launchPreset";
import { agentsStore, useAgents } from "@/agents/agentsStore";
import { placeFleet } from "@/agents/quickActions";
import { Button } from "@/components/ui/button";
import { fleetNeeds, noFleetCli } from "@/fleet/cliNames";
import { useMessages } from "@/i18n";
import { GreyedHint } from "@/shell/GreyedHint";
import { isCanvas, useWorkspaces } from "@/store/workspaces";
import { fleetTypesMessages } from "./messages";

/** Start a Fleet of a type (none: Generic) on the last canvas shown, as a preset's page starts an agent. Greyed, its hint says why. */
export function StartFleetButton({ name, typeId }: { name: string; typeId?: string }) {
  const t = useMessages(fleetTypesMessages);
  const noCli = useAgents((s) => noFleetCli(s.agents, s.loaded));
  const hasCanvas = useWorkspaces((s) => s.workspaces.some(isCanvas));
  useEffect(() => {
    if (!agentsStore.getState().loaded) void agentsStore.getState().load().catch(() => undefined);
  }, []);
  const why = !hasCanvas ? t.noCanvas : noCli ? fleetNeeds() : null;
  return (
    <GreyedHint label={why ?? t.startOnLast} className="inline-block">
      <Button type="button" variant="outline" size="sm" data-start-fleet="" aria-label={t.startLabel(name)} disabled={why !== null} onClick={() => void showCanvas().then((shown) => shown && placeFleet(undefined, typeId))} className="disabled:text-dp-text-3 disabled:opacity-100">
        <Network data-icon="inline-start" />
        {t.start}
      </Button>
    </GreyedHint>
  );
}
