import { Check, GitBranch, SquareChevronRight, SquareTerminal, Terminal, type LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useMessages } from "@/i18n";
import type { ShellKind } from "@/ipc/pty";
import { cn } from "@/lib/utils";
import { SHELL_LABELS } from "@/nodes/terminal/launch";
import { AGENTS } from "./catalog";
import { agentsMessages } from "./messages";
import { brandTile, FOOT, MenuBack, NAME, ROW, SUB, TILE } from "./menuRows";

/** What each shell is drawn with: PowerShell's prompt, cmd's window, Git's branch, a plain prompt for the Unix ones. */
const SHELL_ICONS: Record<ShellKind, LucideIcon> = {
  default: Terminal,
  powershell: SquareChevronRight,
  pwsh: SquareChevronRight,
  cmd: SquareTerminal,
  gitbash: GitBranch,
  wsl: Terminal,
};

/** A shell's icon, in the Shell agent's chip: the same as its row in the ＋ menu. */
export function ShellIcon({ shell, className }: { shell: ShellKind; className?: string }) {
  const Icon = SHELL_ICONS[shell];
  return (
    <span className={cn(TILE, className)} style={brandTile(AGENTS.shell.tint)}>
      <Icon />
    </span>
  );
}

/**
 * The ＋ menu's "Shell": the shells this machine has, one row each. `chosen` (the last one picked, else the
 * launch options' shell) has the check and the keyboard, so Enter opens it again.
 */
export function ShellPicker(props: { shells: readonly ShellKind[]; chosen: ShellKind; hint: string; onBack: () => void; onPick: (shell: ShellKind) => void }) {
  const { shells, chosen, hint, onBack, onPick } = props;
  const t = useMessages(agentsMessages).shellPicker;
  return (
    <div className="flex flex-col">
      <MenuBack onClick={onBack}>{t.title}</MenuBack>
      <div role="group" aria-label={t.title} className="mt-1 flex flex-col">
        {shells.map((shell) => (
          <Button
            key={shell}
            type="button"
            variant="ghost"
            data-shell-pick={shell}
            // Focused on mount: the menu's own focus rule leaves a control a view focused itself.
            autoFocus={shell === chosen}
            onClick={() => onPick(shell)}
            className={ROW}
          >
            <ShellIcon shell={shell} />
            <span className="min-w-0 flex-1">
              <span className={NAME}>{SHELL_LABELS[shell]}</span>
              <span className={SUB}>{t.hints[shell]}</span>
            </span>
            <span className="grid size-3.5 shrink-0 place-items-center">{shell === chosen && <Check className="size-3.5 text-dp-accent-ink" />}</span>
          </Button>
        ))}
      </div>
      <p className={FOOT}>{hint}</p>
    </div>
  );
}
