import { useId } from "react";
import { toast } from "sonner";
import { AGENTS } from "@/agents/catalog";
import { catalogMessages } from "@/commands/catalog/messages";
import { confirmAction } from "@/components/confirm";
import { Button } from "@/components/ui/button";
import { messages, useMessages } from "@/i18n";
import { AGENT_IDS, type AgentId } from "@/ipc/pty";
import { resetAllMenus, resetMenu, setMenuLayout, useMenuLayouts } from "@/menus/menuLayout";
import type { MenuId } from "@/menus/menus";
import { menusMessages } from "@/menus/messages";

/** A key's name in the editor: a block's own, an agent's, else its command's full name in the catalog. */
export function nameOfKey(key: string): string {
  const own = messages(menusMessages).keys[key];
  if (own) return own;
  const launch = key === "agent.custom" ? "custom" : key.startsWith("agent.launch.") ? key.slice("agent.launch.".length) : null;
  if (launch && (AGENT_IDS as readonly string[]).includes(launch)) return AGENTS[launch as AgentId].label;
  return (messages(catalogMessages).commands as Record<string, { label: string } | undefined>)[key]?.label ?? key;
}

/** A group of rows under its name: pinned, in the menu (by section), hidden. */
export function Group({ label, children }: { label: string; children: React.ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="flex flex-col gap-0.5">
      <h4 id={id} className="dp-label px-2">
        {label}
      </h4>
      <ul className="flex flex-col">{children}</ul>
    </section>
  );
}

/** "Reset this menu" (at once, with an Undo) and "Reset all menus…" (asks first), under any menu's editor. */
export function ResetBar({ menu }: { menu: MenuId }) {
  const t = useMessages(menusMessages);
  const layouts = useMenuLayouts();
  const changed = menu in layouts;
  const reset = async () => {
    const was = layouts[menu];
    await resetMenu(menu);
    // The reset is at once; its Undo puts the layout back.
    toast(t.resetDone(t.menus[menu as keyof typeof t.menus]), { action: { label: t.undo, onClick: () => was && void setMenuLayout(menu, was) } });
  };
  return (
    <div className="flex items-center gap-2 border-t border-dp-line pt-3">
      <Button type="button" variant="ghost" size="sm" disabled={!changed} onClick={() => void reset()}>
        {t.reset}
      </Button>
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="text-dp-danger"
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
