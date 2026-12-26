import { useState } from "react";
import { MessageCircle, Plus } from "lucide-react";
import { toast } from "sonner";
import { PointMenu } from "@/agents/PointMenu";
import type { Point } from "@/agents/terminals";
import { useUiRequest } from "@/commands/uiRequests";
import { DropdownMenuItem, DropdownMenuSeparator } from "@/components/ui/dropdown-menu";
import { messages, useMessages } from "@/i18n";
import { nodesStore } from "@/store/nodes";
import { screenTabId, screenWorkspaces } from "@/store/screen";
import { openChatView } from "../chatViewStore";
import { startChat } from "../list/useChatList";
import { addToChat, chatsToAddTo, linesOf, type ChatChoice } from "./addToChat";
import { chatTerminalMessages } from "./messages";

interface Asked {
  text: string;
  at: Point;
  chats: ChatChoice[];
}

/**
 * The chats the text selected in a terminal can go to (the terminal ring's "Add to a chat", the palette's): the one
 * picked gets it in the message being written, nothing is sent, and the person stays where they are.
 */
export function AddToChatMenu() {
  const t = useMessages(chatTerminalMessages);
  const [asked, setAsked] = useState<Asked | null>(null);
  useUiRequest("addToChat", ({ text, at }) => {
    const workspaces = screenWorkspaces();
    const activeId = screenTabId();
    const { nodes, isClosed } = nodesStore.getState();
    setAsked({ text, at, chats: chatsToAddTo({ nodes, isClosed, workspaces, activeId }) });
    return true;
  });
  const text = asked?.text ?? "";
  const pick = ({ nodeId, name }: ChatChoice) => {
    setAsked(null);
    addToChat(nodeId, text);
    const words = messages(chatTerminalMessages);
    toast.success(words.added(name), { description: words.lines(linesOf(text)), action: { label: words.openChat, onClick: () => openChatView(nodeId) } });
  };
  const fresh = () => {
    setAsked(null);
    void startChat().then((nodeId) => nodeId && addToChat(nodeId, text));
  };
  return (
    <PointMenu at={asked?.at ?? null} label={t.menu} onClose={() => setAsked(null)} className="w-64 p-1" anchorProps={{ "data-add-to-chat-anchor": "" }}>
      {asked?.chats.map((chat) => (
        <DropdownMenuItem key={chat.nodeId} data-add-to={chat.nodeId} onSelect={() => pick(chat)}>
          <MessageCircle aria-hidden className="text-dp-text-2" />
          <span className="shrink-0">{chat.name}</span>
          {chat.title && <span className="min-w-0 truncate text-xs text-dp-text-2">{chat.title}</span>}
        </DropdownMenuItem>
      ))}
      {asked !== null && asked.chats.length > 0 && <DropdownMenuSeparator />}
      <DropdownMenuItem data-add-to-new onSelect={fresh}>
        <Plus aria-hidden className="text-dp-text-2" />
        {t.newChat}
      </DropdownMenuItem>
    </PointMenu>
  );
}
