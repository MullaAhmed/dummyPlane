import { Button } from "@/components/ui/button";
import { useMessages } from "@/i18n";
import type { AgentId } from "@/ipc/pty";
import { cn } from "@/lib/utils";
import { AGENTS, DELETES_NOT_BLOCKED } from "./catalog";
import { agentsMessages } from "./messages";
import { brandTile, MenuBack, META, NAME, SUB, TILE } from "./menuRows";
import { NotGuardedTag } from "./NotGuardedTag";

/**
 * The ＋ menu's "Install another agent…": the agents known not to be on this PC, each with its Install, which opens the
 * command to read before anything runs. An agent dummyPlane does not guard says so here, where it is a reason to think twice:
 * as a short tag on its maker's line, so every row keeps the same two lines and the same height.
 */
export function InstallAgentList({ ids, onBack, onInstall }: { ids: readonly AgentId[]; onBack: () => void; onInstall: (agent: AgentId) => void }) {
  const t = useMessages(agentsMessages);
  return (
    <div className="flex flex-col">
      <MenuBack onClick={onBack}>{t.installList.title}</MenuBack>
      {ids.length === 0 ? (
        <p className={`${META} py-2`}>{t.installList.none}</p>
      ) : (
        <div role="group" aria-label={t.installList.title} data-install-rows className="mt-1 flex flex-col">
          {ids.map((id) => {
            const meta = AGENTS[id];
            const risky = DELETES_NOT_BLOCKED.has(id);
            return (
              // The same row as the menu's: the tile, the name and its maker, then its Install where a row has its chevron.
              <div key={id} data-install-row={id} className="flex min-h-10 items-center gap-2 rounded-md px-2 py-1">
                <span className={TILE} style={brandTile(meta.tint)}>
                  <meta.Icon />
                </span>
                <span className="min-w-0 flex-1">
                  <span className={NAME}>{meta.label}</span>
                  {/* Name over maker on every row; a warning is a tag on the maker's line, never a line of its own. */}
                  <span className="flex min-w-0 items-center gap-2">
                    <span className={cn(SUB, "min-w-0")}>{meta.vendor}</span>
                    {risky && <NotGuardedTag id={id} />}
                  </span>
                </span>
                <Button
                  type="button"
                  size="xs"
                  data-install={id}
                  aria-label={t.install.installAgent(meta.label)}
                  aria-description={risky ? t.agentMenu.deletesNotBlocked : undefined}
                  onClick={() => onInstall(id)}
                  variant="outline"
                  className="shrink-0 rounded-sm bg-transparent px-2 text-(length:--text-ui) font-medium text-dp-text active:scale-100"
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
