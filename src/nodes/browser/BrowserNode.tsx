/*
 * A chat's browser on the canvas: the browser of the chat view in a node's frame. Its picture runs while the node is in
 * view and the canvas is near enough to read; else it shows its title, its address and the last picture.
 */
import { useState } from "react";
import { Globe, Link, X } from "lucide-react";
import { useStore } from "zustand";
import { AGENTS } from "@/agents/catalog";
import { removeNode } from "@/agents/terminals";
import { useCanvas } from "@/canvas/canvasStore";
import { useEntrance } from "@/canvas/entranceSignal";
import { useChatView } from "@/chat/chatViewStore";
import { ChatBrowser } from "@/chat/beside/browser/ChatBrowser";
import { InlineProblem } from "@/components/InlineProblem";
import type { BrowserTab } from "@/engine/browser/tabs";
import { useMessages } from "@/i18n";
import { cn } from "@/lib/utils";
import { copyNodeLink } from "@/nodes/copyLink";
import { farStore } from "@/nodes/far/farZoom";
import { useInFoldedGroup } from "@/nodes/foldedGroup";
import { nodesMessages } from "@/nodes/messages";
import { frameStyle, NODE_FRAME } from "@/nodes/terminal/frame";
import { HeaderButton, NodeHeader, NodeHeaderEnd } from "@/nodes/terminal/NodeHeader";
import { nodesStore, terminalOf, useNodes } from "@/store/nodes";
import { useWorkspaces } from "@/store/workspaces";
import { browserNodeMessages } from "./messages";

export default function BrowserNode({ nodeId }: { nodeId: string }) {
  const t = useMessages(browserNodeMessages);
  const links = useMessages(nodesMessages).link;
  const record = useNodes((s) => s.nodes[nodeId]);
  const payload = record?.kind === "browser" ? record.payload : null;
  const chat = useNodes((s) => (payload ? terminalOf(s.nodes[payload.chatId]) : undefined));
  const selected = useCanvas((s) => s.view.selectedIds.includes(nodeId));
  // In quarter steps: the picture's size is asked in steps anyway, and a zoom under way draws nothing again.
  const zoom = useCanvas((s) => Math.ceil(s.view.zoom * 4) / 4);
  const far = useStore(farStore, (s) => s.far);
  // The chat view stands over the canvas, which stays mounted under it.
  const chatView = useChatView((s) => s.open);
  // So does another tab, under which the canvas may be kept.
  const away = useWorkspaces((s) => record !== undefined && s.activeId !== null && s.activeId !== record.workspaceId);
  const covered = chatView || away;
  const entering = useEntrance(nodeId);
  const hidden = useInFoldedGroup(nodeId);
  const [address, setAddress] = useState("");

  if (hidden) return null;
  const chatName = chat ? chat.name || AGENTS[chat.agent].label : "";
  const title = payload?.title || t.title;
  const onTab = (tab: BrowserTab | null) => {
    const url = tab?.navStatus.url?.replace(/^about:blank$/, "") ?? "";
    setAddress(url);
    const next = tab?.navStatus.title?.trim() || url;
    if (next && next !== payload?.title) nodesStore.getState().update(nodeId, { title: next });
  };

  return (
    <div data-browser-node={nodeId} className={cn(NODE_FRAME, "bg-dp-surface text-dp-text", entering !== null && "dp-enter")} style={frameStyle(selected, false)}>
      <NodeHeader>
        <Globe aria-hidden className="size-4 shrink-0 text-dp-text-2" />
        <span data-node-title className="flex min-w-0 items-baseline gap-2">
          {!far && <span className="min-w-0 truncate dp-chrome-name font-medium text-dp-text">{title}</span>}
          {chatName && <span className="min-w-0 shrink-[9999] truncate dp-chrome-text text-dp-text-2">{t.of(chatName)}</span>}
        </span>
        <NodeHeaderEnd>
          <HeaderButton label={links.copy} onClick={() => void copyNodeLink("browser", nodeId)}>
            <Link />
          </HeaderButton>
          <HeaderButton label={t.close} onClick={() => removeNode(nodeId)}>
            <X />
          </HeaderButton>
        </NodeHeaderEnd>
      </NodeHeader>
      {chat ? (
        <ChatBrowser
          nodeId={payload!.chatId}
          place="node"
          inSight={!far && !covered}
          zoom={zoom}
          onTab={onTab}
          cover={
            far && (
              // Too far to read the bars: the page's name and address, large, over the last picture.
              <div data-browser-far="" className="shrink-0 border-b border-dp-line px-6 py-5 text-center">
                <p className="truncate text-4xl font-medium text-dp-text">{title}</p>
                {address && <p className="truncate font-mono text-2xl text-dp-text-2">{address}</p>}
              </div>
            )
          }
        />
      ) : (
        <InlineProblem tone="warning" title={t.noChat} next={t.noChatNext} />
      )}
    </div>
  );
}
