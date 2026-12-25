import { useId, useState } from "react";
import { ChevronRight } from "lucide-react";
import { useMessages } from "@/i18n";
import { cn } from "@/lib/utils";
import { notOn } from "@/agents/notOn";
import { AGENTS } from "@/agents/catalog";
import type { AgentId } from "@/ipc/pty";
import { canvasMessages } from "./messages";
import { keepCanvasFocus } from "./PanelAction";

/**
 * The edit panel's last line: "Not on <CLI>", folded. It lists what the terminal's CLI does not do with dummyPlane, read
 * from the capability table: a limit with its reason, and what is only not built yet as "Not yet on <CLI>". Nothing when the
 * CLI does it all (Claude), or has no agent features (Shell, Custom).
 */
export function NotOnFold({ agent }: { agent: AgentId }) {
  const t = useMessages(canvasMessages).selection.notOn;
  const [open, setOpen] = useState(false);
  const listId = useId();
  const rows = notOn(agent);
  if (rows.length === 0) return null;
  const cli = AGENTS[agent].label;
  return (
    <div data-not-on className="border-t border-dp-line pt-2">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        onMouseDown={keepCanvasFocus}
        onClick={() => setOpen((was) => !was)}
        className="flex w-full items-center gap-1 rounded-sm py-1 text-left text-xs text-dp-text-2 hover:text-dp-text focus-visible:ring-2 focus-visible:ring-dp-accent focus-visible:outline-none"
      >
        <ChevronRight aria-hidden className={cn("size-3.5 shrink-0 transition-transform duration-(--dp-dur-fast) ease-(--dp-ease-out) motion-reduce:transition-none", open && "rotate-90")} />
        {t.title(cli)}
      </button>
      {open && (
        <ul id={listId} className="mt-1 grid gap-1.5 pl-[18px] text-xs leading-4 text-dp-text-3">
          {rows.map(({ feature, why }) => (
            <li key={feature} data-not-on-feature={feature} className="break-words">
              <span className="text-dp-text-2">{t.features[feature]}</span>: {why ?? t.notYet(cli)}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
