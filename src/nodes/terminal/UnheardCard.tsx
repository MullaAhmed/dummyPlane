import { useStore } from "zustand";
import { useMessages } from "@/i18n";
import { cn } from "@/lib/utils";
import { nodesMessages } from "@/nodes/messages";
import { agentUnheardStore } from "@/store/agentUnheard";

/**
 * On a Claude terminal dummyPlane hears nothing from: its delete question cannot work, and what to do. It stops
 * nothing: the person sits before the terminal. Clicks go through it to the terminal.
 */
export function UnheardCard({ nodeId, className }: { nodeId: string; className?: string }) {
  const unheard = useStore(agentUnheardStore, (s) => s.nodes[nodeId] === true);
  const t = useMessages(nodesMessages).unheard;
  if (!unheard) return null;
  return (
    <div
      role="status"
      data-unheard-card={nodeId}
      className={cn("pointer-events-none rounded-lg border border-dp-danger bg-dp-surface px-3 py-2 dp-chrome-text shadow-dp", className)}
    >
      <span className="block font-medium text-dp-danger">{t.title}</span>
      <span className="block text-dp-text-2">{t.what}</span>
    </div>
  );
}
