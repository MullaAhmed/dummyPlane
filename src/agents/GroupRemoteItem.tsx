import { DropdownMenuCheckboxItem } from "@/components/ui/dropdown-menu";
import { useMessages } from "@/i18n";
import { useNodes } from "@/store/nodes";
import { agentsMessages } from "./messages";
import { groupMembers } from "./groups";
import { allWantRemote, setRemoteControlAll } from "./remoteControl";

/**
 * Remote Control of a group, one row: checked when every Claude session of it has it on (or asked for at its next start).
 * A group where some have it and some do not reads unchecked: choosing it turns it on for all; checked, it turns it off for all.
 */
export function GroupRemoteItem({ groupId }: { groupId: string }) {
  const t = useMessages(agentsMessages);
  // Read again when a session's choice changes.
  useNodes((s) => s.nodes);
  const members = groupMembers(groupId);
  const checked = allWantRemote(members);
  return (
    <DropdownMenuCheckboxItem checked={checked} onSelect={() => void setRemoteControlAll(members, !checked)}>
      {t.remote.label}
    </DropdownMenuCheckboxItem>
  );
}
