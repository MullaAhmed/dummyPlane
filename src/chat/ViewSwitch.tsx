import { useMessages } from "@/i18n";
import { cn } from "@/lib/utils";
import { useWorkspaces } from "@/store/workspaces";
import { closeChatView, openChatView, useChatView } from "./chatViewStore";
import { chatMessages } from "./messages";

const SIDE =
  "flex h-6 items-center rounded-md border border-transparent px-2 text-xs text-dp-text-2 outline-none transition-[background-color,color,scale] duration-(--dp-dur-fast) ease-(--dp-ease-out) motion-reduce:transition-[background-color,color] hover:text-dp-text aria-[pressed=false]:hover:bg-dp-hover active:scale-[0.97] motion-reduce:active:scale-100 focus-visible:ring-2 focus-visible:ring-dp-accent/70 aria-pressed:border-dp-line aria-pressed:bg-dp-pill-on aria-pressed:text-dp-text";

/** Canvas or Chat: the two views of the project's agents, in the title bar, while a canvas is the tab on screen. */
export function ViewSwitch() {
  const t = useMessages(chatMessages).view;
  const open = useChatView((s) => s.open);
  const canvas = useWorkspaces((s) => (s.workspaces.find((w) => w.id === s.activeId)?.kind ?? "canvas") === "canvas");
  if (!canvas) return null;
  return (
    <div role="group" aria-label={t.switch} data-view-switch="" className="flex shrink-0 items-center gap-0.5">
      <button type="button" aria-pressed={!open} className={cn(SIDE)} onClick={closeChatView}>
        {t.canvas}
      </button>
      <button type="button" aria-pressed={open} className={cn(SIDE)} onClick={() => openChatView()}>
        {t.chat}
      </button>
    </div>
  );
}
