import { ShieldAlert } from "lucide-react";
import { useMessages } from "@/i18n";
import type { AgentId } from "@/ipc/pty";
import { cn } from "@/lib/utils";
import { Hint } from "@/shell/buttons";
import { agentsMessages } from "./messages";

/**
 * An agent whose commands dummyPlane does not read (`DELETES_NOT_BLOCKED`), as a short tag on its maker line: a shield and
 * "Not guarded" in the wait ink, one 16 px line like the maker's, so a row with it is as tall as any other. The whole
 * sentence (`agentMenu.deletesNotBlocked`) is its hint; a row that shows it gives that sentence to a screen reader as `aria-description`.
 */
export function NotGuardedTag({ id, className }: { id: AgentId; className?: string }) {
  const t = useMessages(agentsMessages);
  return (
    <Hint label={t.agentMenu.deletesNotBlocked} side="right">
      <span data-deletes-not-blocked={id} className={cn("inline-flex shrink-0 items-center gap-1 text-xs leading-4 text-dp-wait", className)}>
        <ShieldAlert aria-hidden className="size-3" />
        {t.agentMenu.notGuarded}
      </span>
    </Hint>
  );
}
