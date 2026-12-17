import { AGENTS } from "@/agents/catalog";
import { useGrace } from "@/components/EmptyState";
import type { AgentId } from "@/ipc/pty";
import { useMessages } from "@/i18n";
import { nodesMessages } from "@/nodes/messages";
import { heldPreview, useBoot } from "./boot";
import { DOT_OF_TONE, StatusDot } from "./StatusDot";

/**
 * Over a terminal whose CLI starts, until its prompt is up (./boot.ts): it says so, and shows what the user typed
 * meanwhile, which nothing echoes yet and which goes in once it is ready. A start quicker than the grace shows nothing,
 * each start its own grace. Clicks go through it to the terminal, which keeps the keyboard.
 */
export function BootCard({ nodeId, agent }: { nodeId: string; agent: AgentId }) {
  const held = useBoot(nodeId);
  // Mounted for each boot: the grace starts again with it.
  return held === undefined ? null : <Booting agent={agent} held={held} nodeId={nodeId} />;
}

function Booting({ nodeId, agent, held }: { nodeId: string; agent: AgentId; held: readonly string[] }) {
  const t = useMessages(nodesMessages).boot;
  const late = useGrace();
  if (!late) return null;
  const preview = heldPreview(held);
  return (
    <div
      role="status"
      data-boot-card={nodeId}
      className="pointer-events-none absolute inset-x-3 bottom-3 z-10 flex items-center gap-2 rounded-lg border border-dp-line bg-dp-surface px-3 py-2 dp-chrome-text shadow-dp"
    >
      {/* Its pill's dot: a process whose CLI is not up yet (`pillOf`). */}
      <StatusDot state={DOT_OF_TONE.live} />
      <span className="min-w-0">
        <span className="block font-medium text-dp-text">{t.title(AGENTS[agent].label)}</span>
        <span className="block truncate text-dp-text-2">{preview ? t.kept(preview) : t.hint}</span>
      </span>
    </div>
  );
}
