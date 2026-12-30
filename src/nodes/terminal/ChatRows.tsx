import { Copy, Folder, GitBranch, Hash, List, MessageSquarePlus, type LucideIcon } from "lucide-react";
import { toast } from "sonner";
import {
  DropdownMenuItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from "@/components/ui/dropdown-menu";
import { groupOf } from "@/canvas/groups";
import { canvasStore } from "@/canvas/canvasStore";
import { NODE_GAP } from "@/agents/groupLayout";
import { ChatMenuItems, type Asking } from "@/chat/list/ChatListMenu";
import { chatListMessages } from "@/chat/list/messages";
import { apply } from "@/chat/list/useChatList";
import { menuFor, type MenuId } from "@/engine/manage/menu";
import { chatChanges } from "@/engine/manage/live";
import { addChat, placeChatOf } from "@/engine/placeChat";
import { engineMessages } from "@/engine/messages";
import { messages, useMessages } from "@/i18n";
import { toastError } from "@/lib/errorToast";
import type { CommandContext } from "@/commands/command";
import { CommandItem } from "@/menus/CommandItem";
import { nodesStore } from "@/store/nodes";
import { useNodeCwd } from "@/usage/usageStore";
import type { TerminalPayload } from "@/nodes/types";
import { nodesMessages } from "../messages";
import { agentFolder, useWorktree, workplaceOf } from "./worktree";

// The rows of a chat's ⋯ that are no command of the registry: the same ones the Chat view's menu has (t3/chatMenu.ts).

/** What the chat's row in the list takes; the rest of the list's menu is the list's alone. */
const IN_LIST: readonly MenuId[] = ["pin", "unpin", "settle", "unsettle", "snooze", "unsnooze", "markUnread"];
const NO_TAGS = { tags: [], groups: [], chatOf: () => undefined };

/** Where the chat works now, as its foot says it. */
function useWorks(nodeId: string, payload: TerminalPayload, running: boolean) {
  const cwd = useNodeCwd(nodeId);
  const works = workplaceOf(payload);
  const folder = works ?? agentFolder(payload, cwd, running);
  const worktree = useWorktree(agentFolder(payload, cwd, running), works);
  return { folder, worktree };
}

function copy(what: string, text: string) {
  const t = messages(nodesMessages).header;
  navigator.clipboard.writeText(text).then(
    () => void toast.success(t.copied(what)),
    (error: unknown) => void toastError(t.copyFailed(what), { error }),
  );
}

function Plain({ icon: Icon, label, onSelect }: { icon: LucideIcon; label: string; onSelect: () => void }) {
  return (
    <DropdownMenuItem onSelect={onSelect}>
      <Icon aria-hidden />
      {label}
    </DropdownMenuItem>
  );
}

/** "Copy": the chat's link, its link for agents, then what the Chat view's menu has besides. */
export function ChatCopyRows({ nodeId, payload, running, ctx }: { nodeId: string; payload: TerminalPayload; running: boolean; ctx: CommandContext }) {
  const t = useMessages(nodesMessages).header;
  const { folder, worktree } = useWorks(nodeId, payload, running);
  const threadId = payload.engine?.threadId;
  const branch = worktree?.branch;
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger>
        <Copy aria-hidden />
        {t.copy}
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent>
        <CommandItem id="terminal.copyLink" ctx={ctx} />
        <CommandItem id="terminal.copyDummyPlaneLink" ctx={ctx} />
        {threadId && <Plain icon={Hash} label={t.chatId} onSelect={() => copy(t.chatId, threadId)} />}
        {branch && <Plain icon={GitBranch} label={t.branch} onSelect={() => copy(t.branch, branch)} />}
        <Plain icon={Folder} label={t.path} onSelect={() => copy(t.path, folder)} />
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  );
}

/** "New chat on <branch>": a chat beside this one, in its folder and its group. */
export function NewOnBranchRow({ nodeId, payload, running }: { nodeId: string; payload: TerminalPayload; running: boolean }) {
  const t = useMessages(nodesMessages).header;
  const { worktree } = useWorks(nodeId, payload, running);
  if (!worktree?.branch) return null;
  const open = () => {
    const workspaceId = nodesStore.getState().nodes[nodeId]?.workspaceId;
    const element = canvasStore.getState().api?.getSceneElements().find((one) => one.id === nodeId);
    if (!workspaceId || !element) return;
    const center = { x: element.x + element.width * 1.5 + NODE_GAP, y: element.y + element.height / 2 };
    const group = groupOf(canvasStore.getState().frames, nodeId);
    const at = { cwd: worktree.root };
    const placed = group ? placeChatOf(workspaceId, center, { ...at, groupId: group.id }) : addChat(workspaceId, center, at);
    void placed.catch((error: unknown) => toastError(messages(engineMessages).placeFailed, { error }));
  };
  return <Plain icon={MessageSquarePlus} label={t.newChatOn(worktree.branch)} onSelect={open} />;
}

/** "In the chat list": what rules the chat's row there. `ask`: a time of one's own for Snooze, asked in a dialog. */
export function InChatListRow({ threadId, ask }: { threadId: string; ask: (asking: Asking) => void }) {
  const t = useMessages(nodesMessages).header;
  const why = useMessages(chatListMessages).greyed;
  const chat = chatChanges.view()[threadId];
  // The engine has no chat to file before its first message.
  if (!chat) {
    return (
      <DropdownMenuItem disabled className="text-dp-text-3 data-disabled:opacity-100">
        <List aria-hidden />
        <span className="grid min-w-0 flex-1">
          <span className="truncate">{t.inChatList}</span>
          <span data-reason className="text-xs whitespace-normal">
            {why.noReply}
          </span>
        </span>
      </DropdownMenuItem>
    );
  }
  const items = menuFor([chat], { now: new Date().toISOString(), groupsOn: false }).filter((item) => IN_LIST.includes(item.id));
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger>
        <List aria-hidden />
        {t.inChatList}
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent>
        <ChatMenuItems flat items={items} shown={NO_TAGS} change={(ids, change) => void apply(ids, change)} ask={ask} />
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  );
}
