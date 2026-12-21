import { SwitchRow } from "@/canvas/SwitchRow";
import { useMessages } from "@/i18n";
import { nodesMessages } from "@/nodes/messages";
import { setManager } from "./manager";

/** The Edit tab's "Manager" row (`./manager.ts`). */
export function ManagerRow({ nodeId, on }: { nodeId: string; on: boolean }) {
  const t = useMessages(nodesMessages).header;
  const change = (next: boolean) => setManager(nodeId, next);
  return <SwitchRow label={t.coordinator} note={t.managerNote} checked={on} onCheckedChange={change} data-manager="" />;
}
