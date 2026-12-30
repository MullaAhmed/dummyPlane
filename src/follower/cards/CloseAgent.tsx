import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { useMessages } from "@/i18n";
import { QuietButton } from "@/shell/buttons";
import { shellMessages } from "@/shell/messages";
import { agentActivityStore } from "@/store/agentActivity";
import { nodeNameOf, nodesStore, terminalOf } from "@/store/nodes";
import { terminalStatusStore } from "@/store/terminalStatus";
import { act } from "../acts";
import type { Stand } from "../state";

/** The sub-agents `nodeId` opened that are there still, theirs too. */
function familyOf(nodeId: string): string[] {
  const found: string[] = [];
  const nodes = Object.entries(nodesStore.getState().nodes);
  const queue = [nodeId];
  for (let parent = queue.shift(); parent !== undefined; parent = queue.shift()) {
    for (const [id, record] of nodes) {
      if (terminalOf(record)?.spawnedBy !== parent || found.includes(id) || id === nodeId) continue;
      found.push(id);
      queue.push(id);
    }
  }
  return found;
}

const works = (id: string) => terminalStatusStore.getState().statuses[id]?.state === "running" && agentActivityStore.getState().activities[id]?.activity === "working";

/** "Close Batman?", in the window's own words, asked here before the PC is: it says what stops, and offers the sub-agents. */
export function CloseAgent({ nodeId, stand, onDone }: { nodeId: string; stand: Stand; onDone: () => void }) {
  const t = useMessages(shellMessages).closeAgent;
  const alsoId = useId();
  // As it is when asked: the yes is to what is read here, and the PC judges it again.
  const [{ family, names, working, familyWorks }] = useState(() => {
    const family = familyOf(nodeId);
    const { nodes } = nodesStore.getState();
    return { family, names: family.map((id) => nodeNameOf(nodes[id])), working: works(nodeId), familyWorks: family.some(works) };
  });
  const [also, setAlso] = useState(true);
  const { name, fleet } = stand;
  const running = stand.status.state === "running";
  const words = fleet?.mission?.state === "en_cours" ? t.inMission(name) : stand.threadId && !fleet ? t[working ? "chatWorking" : "chatReady"](name) : !running ? t.stopped(name) : fleet ? t[working ? "fleetWorking" : "fleetReady"](name) : t[working ? "agentWorking" : "agentReady"](name);
  const close = () => {
    const taken = also ? family : [];
    void act("close", { nodeId, also: taken, working: working || (also && familyWorks) });
    onDone();
  };
  return (
    <Dialog open onOpenChange={(open) => !open && onDone()}>
      <DialogContent showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>{t.titleOne(name)}</DialogTitle>
          <DialogDescription>{words}</DialogDescription>
        </DialogHeader>
        {family.length > 0 && (
          <div className="flex items-start gap-2">
            <Checkbox id={alsoId} className="mt-0.5" checked={also} onCheckedChange={(checked) => setAlso(checked === true)} />
            <Label htmlFor={alsoId} className="block text-sm leading-5 font-normal text-dp-text-2">
              {t.alsoChildren(names)}
            </Label>
          </div>
        )}
        <DialogFooter>
          <QuietButton onClick={onDone}>{t.cancel}</QuietButton>
          <Button variant="destructive" size="lg" onClick={close}>
            {fleet ? t.confirmFleet : t.confirmOne}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
