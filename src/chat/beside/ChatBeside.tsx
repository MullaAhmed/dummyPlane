import { Suspense, type ReactNode } from "react";
import { X } from "lucide-react";
import { EmptyState } from "@/components/EmptyState";
import { useMessages } from "@/i18n";
import { IconButton } from "@/shell/buttons";
import { chatMessages } from "../messages";
import { closeBeside, toggleBeside, useBeside, type PaneId } from "./besideStore";
import { PANES, type Pane } from "./panes";

/** The chat view's buttons for what stands beside the conversation, in its head: each opens its own and closes it. */
export function BesideButtons({ panes = PANES }: { panes?: readonly Pane[] }) {
  const t = useMessages(chatMessages).beside;
  const open = useBeside((s) => s.pane);
  return panes.map(({ id, icon: Icon }) => (
    <IconButton key={id} label={t[id]} aria-expanded={open === id} data-beside-button={id} onClick={() => toggleBeside(id)}>
      <Icon />
    </IconButton>
  ));
}

/** What is open beside the conversation, or null. */
export const useOpenPane = (panes: readonly Pane[] = PANES): Pane | null => {
  const open = useBeside((s) => s.pane);
  return panes.find(({ id }) => id === open) ?? null;
};

/** Escape is first whoever used it, a menu or a field; left over, it closes the pane, the keyboard back on its button. */
export function ChatBeside({ nodeId, pane: { id, Body } }: { nodeId: string; pane: Pane }) {
  const t = useMessages(chatMessages).beside;
  return (
    <aside
      key={`${nodeId}:${id}`}
      data-beside={id}
      aria-label={t[id]}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || event.defaultPrevented || (event.target as Element).matches("input, textarea, select, [contenteditable='true']")) return;
        event.preventDefault();
        close(id);
      }}
      className="@container/beside flex min-h-0 min-w-0 flex-1 flex-col border-dp-line @3xl/view:border-l"
    >
      <Suspense fallback={<EmptyState grace>{t.loading}</EmptyState>}>
        <Body nodeId={nodeId} />
      </Suspense>
    </aside>
  );
}

function close(id: PaneId) {
  closeBeside();
  document.querySelector<HTMLElement>(`[data-beside-button="${id}"]`)?.focus();
}

/** The head of what stands beside the chat: what it is, what it holds, its own buttons, then the way out. */
export function PaneHead({ id, aside, children }: { id: PaneId; aside?: ReactNode; children?: ReactNode }) {
  const t = useMessages(chatMessages).beside;
  return (
    <header className="flex h-10 shrink-0 items-center gap-2 border-b border-dp-line pr-2 pl-3">
      <h3 className="shrink-0 text-(length:--text-ui) font-medium text-dp-text">{t[id]}</h3>
      {aside && <span className="min-w-0 truncate text-xs text-dp-text-2">{aside}</span>}
      <span className="ml-auto flex shrink-0 items-center gap-1">
        {children}
        <IconButton label={t.close} onClick={() => close(id)}>
          <X />
        </IconButton>
      </span>
    </header>
  );
}
