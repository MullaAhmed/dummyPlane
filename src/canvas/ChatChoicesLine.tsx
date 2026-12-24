import { Check, Loader2, RotateCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { chatOf, chatStore, useChatLink } from "@/engine/chatStore";
import { activeRun } from "@/engine/reducer";
import { useChoicesState, type ChoicesState } from "@/engine/together/rechoose";
import { useMessages } from "@/i18n";
import type { ExtensionChoice } from "@/ipc/claudeExtensions";
import { cn } from "@/lib/utils";
import { useStore } from "zustand";
import { restartNow } from "./launchRestart";
import { canvasMessages } from "./messages";
import { keepCanvasFocus } from "./PanelAction";
import { useRestartPending } from "./startedChoice";

/**
 * Under a chat's lists, in the place of a terminal's restart line: its agent takes a change by itself once it rests, its
 * conversation kept (`@/engine/together/rechoose`). It says where a change stands, and its button takes it now or, after
 * a failure, again.
 */
export function ChatChoicesLine({ nodeId, choice }: { nodeId: string; choice: ExtensionChoice | undefined }) {
  const state = useChoicesState(nodeId);
  const pending = useRestartPending(nodeId, choice);
  const works = useStore(chatStore, () => activeRun(chatOf(nodeId)) !== undefined);
  const offline = useChatLink(nodeId).state !== "ready";
  return <ChatChoicesView state={state} pending={pending} works={works} offline={offline} take={() => restartNow(nodeId)} />;
}

/** The line itself, from where the change stands: `pending`, the chat runs on other choices than its card's. */
export function ChatChoicesView({ state, pending, works, offline, take }: { state: ChoicesState | undefined; pending: boolean; works: boolean; offline: boolean; take: () => void }) {
  const { restartNow: now, runningOldChoice, chatChoices: t } = useMessages(canvasMessages).selection;
  const blocked = works || offline;
  const wrong = state === "failed" || state === "refused";
  const line =
    state === "applying" || state === "done" || wrong
      ? t[state]
      : state === "waiting" || (pending && blocked)
        ? offline
          ? t.offline
          : works
            ? t.atWork
            : t.soon
        : pending
          ? runningOldChoice
          : t.applies;
  const applying = state === "applying";
  const offered = applying || wrong || (state !== "done" && (pending || state === "waiting"));
  return (
    <div className="flex shrink-0 items-center justify-between gap-3 border-t border-dp-line pt-2">
      <p
        role="status"
        data-chat-choices={state ?? ""}
        className={cn("flex min-w-0 items-center gap-1.5 py-1.5 text-xs leading-4 break-words", wrong ? "text-dp-danger" : offered || state === "done" ? "text-dp-text" : "text-dp-text-2")}
      >
        {state === "done" && <Check aria-hidden className="size-3.5 shrink-0" />}
        {line}
      </p>
      {offered && (
        <Button
          type="button"
          variant="secondary"
          size="sm"
          disabled={applying || blocked}
          onMouseDown={keepCanvasFocus}
          onClick={take}
          className="shrink-0 text-xs font-normal text-dp-text-2 hover:text-dp-text"
        >
          {applying ? <Loader2 aria-hidden className="size-3.5 dp-turning" /> : <RotateCw aria-hidden className="size-3.5" />}
          {applying ? t.restarting : wrong ? t.again : now}
        </Button>
      )}
    </div>
  );
}
