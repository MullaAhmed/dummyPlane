import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useMessages } from "@/i18n";
import type { AgentId } from "@/ipc/pty";
import { AGENTS, DELETES_NOT_BLOCKED } from "./catalog";
import { BACK } from "./InstallPrompt";
import { agentsMessages } from "./messages";

/**
 * The ＋ menu's "Install another agent…": the agents known not to be on this PC, each with its Install, which opens the
 * command to read before anything runs. An agent dummyPlane does not guard says so here, where it is a reason to think twice.
 */
export function InstallAgentList({ ids, onBack, onInstall }: { ids: readonly AgentId[]; onBack: () => void; onInstall: (agent: AgentId) => void }) {
  const t = useMessages(agentsMessages);
  return (
    <div className="grid gap-2 p-1">
      <Button type="button" variant="ghost" size="xs" onClick={onBack} className={BACK}>
        <ArrowLeft className="size-3.5" /> {t.installList.title}
      </Button>
      {ids.length === 0 ? (
        <p className="px-2 text-(length:--text-ui) leading-5 text-dp-text-2">{t.installList.none}</p>
      ) : (
        <div role="group" aria-label={t.installList.title} data-install-rows className="grid gap-0.5">
          {ids.map((id) => {
            const meta = AGENTS[id];
            return (
              <div key={id} data-install-row={id} className="flex items-center gap-2.5 rounded-md px-2 py-1.5">
                <span className="grid size-7 shrink-0 place-items-center rounded-md" style={{ backgroundColor: `color-mix(in srgb, ${meta.tint} 18%, transparent)` }}>
                  <meta.Icon className="size-4" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-(length:--text-ui) font-medium text-dp-text">{meta.label}</span>
                  <span className="block text-xs text-dp-text-2">{meta.vendor}</span>
                  {DELETES_NOT_BLOCKED.has(id) && (
                    <span data-deletes-not-blocked={id} className="block text-(length:--text-ui) leading-5 text-dp-text-2">
                      {t.agentMenu.deletesNotBlocked}
                    </span>
                  )}
                </span>
                <Button
                  type="button"
                  size="xs"
                  data-install={id}
                  aria-label={t.install.installAgent(meta.label)}
                  onClick={() => onInstall(id)}
                  className="h-auto border-0 bg-dp-accent-soft px-2 py-0.5 text-xs font-medium text-dp-accent-ink hover:bg-dp-accent/25"
                >
                  {t.install.button}
                </Button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
