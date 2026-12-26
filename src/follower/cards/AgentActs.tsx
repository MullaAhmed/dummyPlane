import { useState, type ReactNode } from "react";
import { Ellipsis, Pause, Play, RotateCcw, Square, StickyNote, X } from "lucide-react";
import { useStore } from "zustand";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { act } from "../acts";
import { makeEdit, newNoteStore } from "../edits";
import { followerMessages } from "../messages";
import { mirrorStore } from "../mirror";
import type { Stand } from "../state";
import { CloseAgent } from "./CloseAgent";

const t = followerMessages.act;

/** What can be done with an agent as it stands: one that would be refused is not shown. */
export function AgentActs({ nodeId, stand }: { nodeId: string; stand: Stand }) {
  const paused = useStore(mirrorStore, (s) => s.paused.includes(nodeId));
  const [closing, setClosing] = useState(false);
  const chat = stand.threadId !== undefined;
  const running = stand.status.state === "running";
  const working = running && stand.activity?.activity === "working";
  const rows: ReactNode[] = [];
  const row = (label: string, icon: ReactNode, onSelect: () => void) =>
    rows.push(
      <DropdownMenuItem key={label} onSelect={onSelect}>
        {icon}
        {label}
      </DropdownMenuItem>,
    );
  if (chat && working) row(t.pause, <Pause />, () => void act("pause", { nodeId }));
  if (chat && paused && !working) row(t.resume, <Play />, () => void act("resume", { nodeId }));
  if (chat ? working : running) row(t.stop, <Square />, () => void act("stop", { nodeId }));
  if (!chat || !working) row(t.restart, <RotateCcw />, () => void act("restart", { nodeId }));
  row(followerMessages.edits.addNote, <StickyNote />, () => void makeEdit("note", { hostId: nodeId, text: "" }).then((done) => done?.made && newNoteStore.setState({ nodeId: done.made })));
  row(t.close, <X />, () => setClosing(true));
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button size="icon-sm" variant="ghost" aria-label={t.more(stand.name)} className="text-dp-text-2 hover:text-dp-text">
            <Ellipsis />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">{rows}</DropdownMenuContent>
      </DropdownMenu>
      {closing && <CloseAgent nodeId={nodeId} stand={stand} onDone={() => setClosing(false)} />}
    </>
  );
}
