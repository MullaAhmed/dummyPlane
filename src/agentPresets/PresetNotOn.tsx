import { useId, useState } from "react";
import { ChevronRight } from "lucide-react";
import { AGENTS } from "@/agents/catalog";
import { useMessages } from "@/i18n";
import type { AgentId } from "@/ipc/pty";
import { cn } from "@/lib/utils";
import { agentPresetsMessages } from "./messages";
import { presetLacks, type PresetPart } from "./parts";

/** The parts that are one CLI's own files: its subagents and the servers a preset carries into its MCP file. */
const OWN_FILES: readonly PresetPart[] = ["agents", "carried"];

/**
 * The editor's last line: "Not on <CLI>", folded. It lists the parts of a preset the CLI does not take, from the
 * capability table: a limit with its reason, and what is only not built yet as "Not yet on <CLI>". Nothing when the CLI
 * takes them all (Claude Code).
 */
export function PresetNotOn({ agent }: { agent: AgentId }) {
  const t = useMessages(agentPresetsMessages).notOn;
  const [open, setOpen] = useState(false);
  const listId = useId();
  const lacks = presetLacks(agent);
  if (lacks.length === 0) return null;
  const cli = AGENTS[agent].label;
  return (
    <div data-preset-not-on className="border-t border-dp-line pt-2">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        onClick={() => setOpen((was) => !was)}
        className="flex w-full items-center gap-1 rounded-sm py-1 text-left text-xs text-dp-text-2 hover:text-dp-text focus-visible:ring-2 focus-visible:ring-dp-accent focus-visible:outline-none"
      >
        <ChevronRight aria-hidden className={cn("size-3.5 shrink-0 transition-transform duration-(--dp-dur-fast) ease-(--dp-ease-out) motion-reduce:transition-none", open && "rotate-90")} />
        {t.title(cli)}
      </button>
      {open && (
        <ul id={listId} className="mt-1 grid gap-1.5 pl-[18px] text-xs leading-4 text-dp-text-3">
          {lacks.map(({ part, why }) => (
            <li key={part} data-preset-not-on-part={part} className="break-words">
              <span className="text-dp-text-2">{t.parts[part]}</span>: {why ?? (OWN_FILES.includes(part) ? t.ownTo(cli) : t.notYet(cli))}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
