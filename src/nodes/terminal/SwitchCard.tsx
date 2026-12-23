import { useGrace } from "@/components/EmptyState";
import { engineMessages } from "@/engine/messages";
import { useSwitching, type Switching } from "@/engine/viewSwitch";
import { useMessages } from "@/i18n";
import { cn } from "@/lib/utils";
import { DOT_OF_TONE, StatusDot } from "./StatusDot";

/**
 * Over an agent whose views switch (`@/engine/viewSwitch`), until its node has turned: it says where it goes and what it
 * waits for, so the view it leaves does not look frozen meanwhile. A switch quicker than the grace shows nothing. Then the
 * new view speaks for itself: a terminal's start card (`./BootCard`), a chat's link state. Clicks go through it.
 */
export function SwitchCard({ nodeId, place = "bottom-3" }: { nodeId: string; place?: string }) {
  const switching = useSwitching(nodeId);
  // Mounted for each switch: the grace starts again with it.
  // Turned already (`starting`): its terminal's start card speaks (`./BootCard`).
  return switching && !switching.starting ? <Going to={switching.to} nodeId={nodeId} place={place} /> : null;
}

function Going({ nodeId, to, place }: { nodeId: string; to: Switching["to"]; place: string }) {
  const t = useMessages(engineMessages).terminal.going;
  const late = useGrace();
  if (!late) return null;
  return (
    <div
      role="status"
      data-switch-card={nodeId}
      className={cn("pointer-events-none absolute inset-x-3 z-10 flex items-center gap-2 rounded-lg border border-dp-line bg-dp-surface px-3 py-2 dp-chrome-text shadow-dp", place)}
    >
      <StatusDot state={DOT_OF_TONE.starting} />
      <span className="min-w-0">
        <span className="block font-medium text-dp-text">{to === "terminal" ? t.terminal : t.chat}</span>
        <span className="block truncate text-dp-text-2">{to === "terminal" ? t.terminalHint : t.chatHint}</span>
      </span>
    </div>
  );
}
