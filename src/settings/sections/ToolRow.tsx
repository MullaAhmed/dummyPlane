import type { ReactNode } from "react";
import { AGENTS } from "@/agents/catalog";
import { useMessages } from "@/i18n";
import type { AgentId } from "@/ipc/pty";
import { settingsMessages } from "../messages";

export interface ToolRowProps {
  agent: AgentId;
  /** Null: not looked for yet. */
  installed: boolean | null;
  /** Null or left out: not known, and nothing is claimed. */
  signedIn?: boolean | null;
  /** Whether the model proxy serves it, in a few words. */
  proxy?: string;
  /** At the line's end. */
  action?: ReactNode;
  /** What is this tool's alone. */
  children?: ReactNode;
}

/** A tool on this PC, under Agents › Advanced: its mark, its name, a few facts, and what is its alone. */
export function ToolRow({ agent, installed, signedIn, proxy, action, children }: ToolRowProps) {
  const t = useMessages(settingsMessages).tools;
  const { Icon, label } = AGENTS[agent];
  const facts = [installed === null ? null : installed ? t.installed : t.notInstalled, signedIn == null ? null : signedIn ? t.signedIn : t.signedOut, proxy].filter(Boolean);
  return (
    <li data-tool={agent} className="py-1.5">
      <div className="flex min-h-8 items-center gap-2">
        <Icon aria-hidden className="size-4 shrink-0" />
        <span className="text-(length:--text-ui) leading-5 font-medium text-dp-text">{label}</span>
        <span data-tool-facts className="min-w-0 flex-1 truncate text-xs text-dp-text-2">
          {facts.join(" · ")}
        </span>
        {action}
      </div>
      {children && <div className="ml-6">{children}</div>}
    </li>
  );
}
