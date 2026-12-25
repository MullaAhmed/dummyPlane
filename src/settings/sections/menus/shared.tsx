import { toast } from "sonner";
import { AGENTS } from "@/agents/catalog";
import { canvasMessages } from "@/canvas/messages";
import { catalogMessages } from "@/commands/catalog/messages";
import { confirmAction } from "@/components/confirm";
import { Button } from "@/components/ui/button";
import { messages, useMessages } from "@/i18n";
import { AGENT_IDS, type AgentId } from "@/ipc/pty";
import { resetAllMenus, resetMenu, setMenuLayout, useMenuLayouts } from "@/menus/menuLayout";
import type { MenuId } from "@/menus/menus";
import { menusMessages } from "@/menus/messages";
import { DetailPart } from "../../parts";

/** A key's name in the editor: a block's own, an agent's, else its command's full name in the catalog. */
export function nameOfKey(key: string): string {
  const own = messages(menusMessages).keys[key];
  if (own) return own;
  if (key === "agent.presets") return messages(canvasMessages).presetsMenu.row;
  const launch = key === "agent.custom" ? "custom" : key.startsWith("agent.launch.") ? key.slice("agent.launch.".length) : null;
  if (launch && (AGENT_IDS as readonly string[]).includes(launch)) return AGENTS[launch as AgentId].label;
  return (messages(catalogMessages).commands as Record<string, { label: string } | undefined>)[key]?.label ?? key;
}

/**
 * A group of rows under its name: pinned, in the menu, hidden. A part of the page's detail (`DetailPart`, `../parts`),
 * with a menu's own anatomy inside: a hairline only where the menu draws one. Its rows' text stands on the part's edge.
 */
export function Group({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <DetailPart heading="h4" label={label}>
      <ul className="-mx-2 flex min-w-0 flex-col">{children}</ul>
    </DetailPart>
  );
}

/** The column an editor's groups stand in. */
export const EDITOR_COLUMN = "flex min-w-0 flex-1 flex-col";

/** "Reset this menu" (at once, with an Undo) and "Reset all menus…" (asks first), under any menu's editor. */
export function ResetBar({ menu }: { menu: MenuId }) {
  const t = useMessages(menusMessages);
  const layouts = useMenuLayouts();
  const changed = menu in layouts;
  // Nothing changed anywhere: nothing to reset, and no red button beside a greyed one (STATE-04).
  const anyChanged = Object.keys(layouts).length > 0;
  const reset = async () => {
    const was = layouts[menu];
    await resetMenu(menu);
    // The reset is at once; its Undo puts the layout back.
    toast.success(t.resetDone(t.menus[menu as keyof typeof t.menus]), { action: { label: t.undo, onClick: () => was && void setMenuLayout(menu, was) } });
  };
  return (
    <div className="flex items-center gap-2 border-t border-dp-line pt-4.5">
      <Button type="button" variant="outline" size="sm" disabled={!changed} onClick={() => void reset()}>
        {t.reset}
      </Button>
      {/* Quiet: it asks before it acts, and the question is where the danger is said. */}
      <Button
        type="button"
        variant="ghost"
        size="sm"
        data-reset-all
        disabled={!anyChanged}
        className="text-dp-text-2 hover:text-dp-text"
        onClick={async () => {
          const yes = await confirmAction({ title: t.resetAllTitle, description: t.resetAllBody, confirm: t.resetAllConfirm, cancel: t.cancel, destructive: true });
          if (yes) await resetAllMenus();
        }}
      >
        {t.resetAll}
      </Button>
    </div>
  );
}
