import { useEffect, useState } from "react";
import { toast } from "sonner";
import { canvasStore } from "@/canvas/canvasStore";
import { Button } from "@/components/ui/button";
import { chatStore } from "@/engine/chatStore";
import { useMessages } from "@/i18n";
import { agentActivityStore } from "@/store/agentActivity";
import { nodesStore } from "@/store/nodes";
import { terminalStatusStore } from "@/store/terminalStatus";
import { closeFinished, finishedAgents } from "./closeFinished";
import { agentsMessages } from "./messages";

/** The count follows the stores at most this often: a chat that streams changes its store many times a second. */
const EVERY_MS = 500;

/** How many agents of the canvas on screen "Close N finished" would close now. */
function useFinishedCount(): number {
  const [count, setCount] = useState(() => finishedAgents().length);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const read = () => {
      timer = undefined;
      setCount(finishedAgents().length);
    };
    const changed = () => (timer ??= setTimeout(read, EVERY_MS));
    read();
    const offs = [nodesStore, terminalStatusStore, agentActivityStore, chatStore, canvasStore].map((store) => store.subscribe(changed));
    return () => {
      offs.forEach((off) => off());
      clearTimeout(timer);
    };
  }, []);
  return count;
}

/** "Close 2 finished", at the foot of the Agents list: there while the canvas on screen holds one that finished. Asks once, naming them. */
export function CloseFinishedButton() {
  const t = useMessages(agentsMessages).panel;
  const count = useFinishedCount();
  const [asking, setAsking] = useState(false);
  if (count === 0) return null;
  const ask = () => {
    setAsking(true);
    void closeFinished()
      .then((asked) => {
        if (!asked) toast.info(t.closeFinishedNone);
      })
      .finally(() => setAsking(false));
  };
  return (
    <Button type="button" variant="ghost" size="sm" data-close-finished disabled={asking} onClick={ask} className="px-2 font-normal text-dp-text-2 hover:text-dp-text">
      {t.closeFinished(count)}
    </Button>
  );
}
