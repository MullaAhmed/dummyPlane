import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import { ArrowUp, FilePen, Loader2, ShieldQuestion, Square, SquareTerminal, Wrench, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { AGENTS } from "@/agents/catalog";
import { stateWords } from "@/agents/messages";
import { canvasStore, useCanvas } from "@/canvas/canvasStore";
import { useEntrance } from "@/canvas/entranceSignal";
import { requestClose } from "@/agents/terminals";
import { useUiRequest } from "@/commands/uiRequests";
import { discardUnsent, openChat, retryChat, sendAgain, sendDraft, stopChat } from "@/engine/chatSession";
import { answerApproval } from "@/engine/chatAnswers";
import { chatStore, useChat, useChatDraft, useChatLink, type ChatLink } from "@/engine/chatStore";
import { engineMessages } from "@/engine/messages";
import { approvalLine } from "@/engine/agentState";
import { feedInput } from "@/engine/chatView";
import { chatPhase, pendingApprovals, queuedMessages, type ChatApproval, type ChatEntry, type ChatPhase, type ChatRequestLine, type ChatState, type ChatTool } from "@/engine/reducer";
import { useMessages } from "@/i18n";
import { cn } from "@/lib/utils";
import { modelLabel } from "@/mission/router";
import { nodesMessages } from "@/nodes/messages";
import type { TerminalPayload } from "@/nodes/types";
import { Markdown } from "@/openui/plainParts";
import { nodesStore } from "@/store/nodes";
import type { TerminalStatus } from "@/store/terminalStatus";
import { ArrivalFlash } from "./ArrivalFlash";
import { keepChatWheel } from "./chatWheel";
import { frameStyle, NODE_FRAME } from "./frame";
import { NameField } from "./NameField";
import { HeaderButton, NodeHeader, NodeHeaderEnd, WIDE_ONLY } from "./NodeHeader";
import type { PillTone } from "./pill";
import { StatusPill } from "./StatusPill";

/**
 * An agent run by the engine, drawn as its conversation (`TerminalPayload.engine`). It is a terminal node all the same,
 * so its links, board cards, group and name are an agent's; only its body differs: what the agent said, the tools it
 * used, what it asks leave for, and a field to write to it. The chat's link to the engine lives outside React
 * (`@/engine/chatSession`): a workspace switch unmounts this view, not the chat.
 */
export function ChatNode({ nodeId, payload }: { nodeId: string; payload: TerminalPayload }) {
  const selected = useCanvas((s) => s.view.selectedIds.includes(nodeId));
  const entering = useEntrance(nodeId);
  const chat = useChat(nodeId);
  const link = useChatLink(nodeId);
  const phase = chatPhase(chat);
  const approvals = useMemo(() => pendingApprovals(chat), [chat]);
  const waiting = approvals.length > 0;
  const rootRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const fieldRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => openChat(nodeId, payload), [nodeId, payload]);

  // Its keys are its own, chords included, as a board's fields' and a note's are: Excalidraw would nudge the node on an
  // arrow, delete it on Backspace, take a letter for a tool, Ctrl+Z or Ctrl+D for the canvas. Enter sends from the field,
  // Shift+Enter writes a new line; Escape leaves the chat, the node let go and unselected. Native, on the node: React's
  // own listener sits above Excalidraw's, too late to keep a key from it.
  const sendRef = useRef<() => void>(() => undefined);
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const listener = (event: KeyboardEvent) => {
      if (!event.isComposing && event.key === "Escape") {
        (document.activeElement as HTMLElement | null)?.blur();
        canvasStore.getState().api?.updateScene({ appState: { activeEmbeddable: null, selectedElementIds: {}, selectedGroupIds: {} } });
      } else if (!event.isComposing && event.key === "Enter" && !event.shiftKey && !event.ctrlKey && !event.metaKey && event.target === fieldRef.current) {
        event.preventDefault();
        sendRef.current();
      }
      event.stopPropagation();
    };
    root.addEventListener("keydown", listener);
    return () => root.removeEventListener("keydown", listener);
  }, []);

  useEffect(() => {
    const root = rootRef.current;
    const canvas = root?.closest<HTMLElement>(".excalidraw");
    if (!root || !canvas) return;
    return keepChatWheel(root, () => scrollRef.current, canvas);
  }, []);

  const send = () => {
    if (link.state === "ready") void sendDraft(nodeId);
  };
  sendRef.current = send;

  const name = payload.name || AGENTS[payload.agent].label;
  return (
    <div
      ref={rootRef}
      data-terminal={nodeId}
      data-chat=""
      className={cn(NODE_FRAME, "bg-dp-terminal", entering !== null && "dp-enter")}
      style={entering !== null ? { ...frameStyle(selected, waiting), animationDelay: `${entering}ms` } : frameStyle(selected, waiting)}
    >
      <ChatHeader nodeId={nodeId} payload={payload} link={link} phase={phase} waiting={waiting} />
      {/* data-terminal-body: the Glass palette paints a terminal's ground here, its frame left clear (index.css). */}
      <div data-terminal-body="" className="relative flex min-h-0 flex-1 flex-col">
        {link.state === "ready" || link.state === "reconnecting" ? (
          <>
            <Conversation nodeId={nodeId} chat={chat} phase={phase} scrollRef={scrollRef} name={name} />
            {/* Out of the scrolling list, just above the field: rows arriving above can never move it under the pointer. */}
            {approvals.length > 0 && <PinnedApproval nodeId={nodeId} approval={approvals[0]} more={approvals.length - 1} />}
            <QueuedLines chat={chat} />
            <Composer nodeId={nodeId} name={name} phase={phase} fieldRef={fieldRef} onSend={send} />
          </>
        ) : (
          <LinkState nodeId={nodeId} payload={payload} link={link} />
        )}
      </div>
      <ArrivalFlash nodeId={nodeId} />
    </div>
  );
}

/** The header's word for the chat, in the agents' one vocabulary (Working, Waiting, Ready, Failed) and the pill's tones. */
function headerWord(link: ChatLink, phase: ChatPhase, waiting: boolean): { label: string; tone: PillTone } {
  const t = engineMessages.states;
  if (link.state === "connecting") return { label: t.starting, tone: "starting" };
  if (link.state === "reconnecting") return { label: t.reconnecting, tone: "starting" };
  if (link.state !== "ready") return { label: stateWords.failed, tone: "failed" };
  if (waiting) return { label: stateWords.waiting, tone: "waiting" };
  if (phase === "stopping") return { label: t.stopping, tone: "working" };
  if (phase === "running" || phase === "queued") return { label: stateWords.working, tone: "working" };
  if (phase === "failed") return { label: stateWords.failed, tone: "failed" };
  return { label: stateWords.ready, tone: "ready" };
}

/** The pill reads the word it is given; this status only keeps it from counting the node as a stopped process. */
const SHOWN_STATUS: TerminalStatus = { state: "running" };

/** A terminal's header, cut to what a chat has: its agent, its name, where it stands, its model, Close. */
function ChatHeader(props: { nodeId: string; payload: TerminalPayload; link: ChatLink; phase: ChatPhase; waiting: boolean }) {
  const { nodeId, payload, link, phase, waiting } = props;
  const [editing, setEditing] = useState(false);
  // "Rename" of the palette, as a terminal's header takes it.
  useUiRequest("renameTerminal", (request) => {
    if (request.id !== nodeId) return false;
    setEditing(true);
    return true;
  });
  const close = useMessages(nodesMessages).terminal.close;
  const meta = AGENTS[payload.agent];
  const word = headerWord(link, phase, waiting);
  return (
    <NodeHeader>
      <meta.Icon aria-hidden className="size-4 shrink-0" />
      <NameField
        value={payload.name || meta.label}
        detail={payload.title}
        editing={editing}
        onEditingChange={setEditing}
        onCommit={(next) => {
          if (next) nodesStore.getState().update(nodeId, { name: next });
        }}
      />
      <NodeHeaderEnd>
        <StatusPill status={SHOWN_STATUS} word={word} labelClassName="@max-xs/head:sr-only" />
        {payload.engine && <span className={cn(WIDE_ONLY, "px-1 text-xs text-dp-text-2")}>{modelLabel(payload.engine.model)}</span>}
        <HeaderButton label={close} onClick={() => requestClose(nodeId)}>
          <X />
        </HeaderButton>
      </NodeHeaderEnd>
    </NodeHeader>
  );
}

/** Before the chat can talk: the engine starting, missing, or failing. */
function LinkState({ nodeId, payload, link }: { nodeId: string; payload: TerminalPayload; link: ChatLink }) {
  const t = useMessages(engineMessages);
  if (link.state !== "missing" && link.state !== "error") {
    return (
      <div className="flex flex-1 items-center justify-center gap-2 text-(length:--text-ui) text-dp-text-2">
        <Loader2 aria-hidden className="size-3.5 motion-safe:animate-spin" />
        {t.connecting}
      </div>
    );
  }
  return (
    <div role="alert" className="flex flex-1 flex-col items-start justify-center gap-1.5 px-4 text-(length:--text-ui)">
      <p className="font-medium text-dp-text">{link.state === "missing" ? t.missing.title : t.failed}</p>
      {link.state === "missing" ? (
        <>
          <p className="text-dp-text-2">{t.missing.where}</p>
          <code className="max-w-full rounded-sm bg-dp-card px-1.5 py-0.5 font-mono text-xs break-all text-dp-text">{link.path}</code>
          <p className="text-dp-text-2">{t.missing.how}</p>
        </>
      ) : (
        <p className="max-w-full text-xs break-words text-dp-text-2">{link.message}</p>
      )}
      <Button type="button" size="sm" variant="outline" className="mt-1" onClick={() => retryChat(nodeId, payload)}>
        {t.retry}
      </Button>
    </div>
  );
}

/** The bottom of the conversation is in sight: new words keep it there, while one reading higher up is left alone. */
const NEAR_BOTTOM_PX = 48;

function Conversation(props: { nodeId: string; chat: ChatState; phase: ChatPhase; scrollRef: RefObject<HTMLDivElement | null>; name: string }) {
  const { nodeId, chat, phase, scrollRef, name } = props;
  const t = useMessages(engineMessages);
  const atBottom = useRef(true);
  useLayoutEffect(() => {
    const box = scrollRef.current;
    if (box && atBottom.current) box.scrollTop = box.scrollHeight;
  }, [chat, scrollRef]);
  const empty = chat.entries.length === 0;
  return (
    <div
      ref={scrollRef}
      role="log"
      aria-label={t.conversation(name)}
      onScroll={(event) => {
        const box = event.currentTarget;
        atBottom.current = box.scrollHeight - box.scrollTop - box.clientHeight < NEAR_BOTTOM_PX;
      }}
      className="min-h-0 flex-1 overflow-y-auto px-3 py-2"
    >
      {empty ? (
        <p className="py-6 text-center text-(length:--text-ui) text-dp-text-2">{t.empty}</p>
      ) : (
        <div className="flex flex-col gap-2">
          {chat.entries.map((entry) => (
            <Entry key={entry.id} nodeId={nodeId} entry={entry} chat={chat} />
          ))}
          {phase === "failed" && <p className="text-xs text-dp-danger">{t.runFailed}</p>}
        </div>
      )}
      {chat.errors.map((error, index) => (
        <p key={index} role="alert" className="mt-2 text-xs break-words text-dp-danger">
          {error}
        </p>
      ))}
    </div>
  );
}

function Entry({ nodeId, entry, chat }: { nodeId: string; entry: ChatEntry; chat: ChatState }) {
  if (entry.kind === "tool") return <ToolLine tool={entry} chat={chat} />;
  if (entry.kind === "request") return <RequestLine request={entry} chat={chat} />;
  if (entry.kind === "notice") return <p className="text-xs text-dp-text-3">{entry.text}</p>;
  if (entry.role === "user") {
    return (
      <div data-chat-user="" className={cn("rounded-md bg-dp-card px-2.5 py-1.5 text-(length:--text-ui) break-words whitespace-pre-wrap", entry.pending ? "text-dp-text-2" : "text-dp-text")}>
        {entry.text}
        {entry.unsent && <Unsent nodeId={nodeId} messageId={entry.id} />}
      </div>
    );
  }
  return <Markdown text={entry.text} reading className="text-dp-text" />;
}

/** Under a message that did not reach the engine while something else was being written: to send again, or remove. */
function Unsent({ nodeId, messageId }: { nodeId: string; messageId: string }) {
  const t = useMessages(engineMessages).unsent;
  return (
    <div className="mt-1 flex items-center gap-1.5 text-xs">
      <span className="text-dp-danger">{t.label}</span>
      <Button type="button" size="xs" variant="outline" onClick={() => void sendAgain(nodeId, messageId)}>
        {t.again}
      </Button>
      <Button type="button" size="xs" variant="ghost" onClick={() => discardUnsent(nodeId, messageId)}>
        {t.drop}
      </Button>
    </div>
  );
}

const baseName = (path: string) => path.split(/[\\/]/).pop() || path;

/** A tool's line: its name as the engine gives it, else the tool's own, else the file it touched. */
function toolLabel(tool: ChatTool, chat: ChatState, t: (typeof engineMessages)["tool"]): string {
  if (tool.type === "todo_list") {
    const steps = feedInput(chat).plans?.[tool.id] ?? [];
    return t.plan(steps.filter((step) => step.status === "completed").length, steps.length);
  }
  if (tool.title) return tool.title;
  if (tool.type === "subagent") return feedInput(chat).agents?.[tool.id]?.title || t.subagent;
  if (tool.type === "file_change" && tool.fileName) return baseName(tool.fileName);
  return tool.toolName ?? tool.input ?? tool.type;
}

function ToolLine({ tool, chat }: { tool: ChatTool; chat: ChatState }) {
  const t = useMessages(engineMessages).tool;
  const Icon = tool.type === "file_change" ? FilePen : tool.type === "command_execution" ? SquareTerminal : Wrench;
  const failed = tool.status === "failed";
  const running = tool.status === "running" || tool.status === "waiting";
  return (
    <div data-chat-tool={tool.type} title={tool.fileName ?? tool.input} className="flex min-w-0 items-center gap-1.5 text-xs text-dp-text-2">
      <Icon aria-hidden className="size-3 shrink-0" />
      <span className="min-w-0 truncate">{toolLabel(tool, chat, t)}</span>
      {running && <Loader2 aria-label={t.running} className="size-3 shrink-0 motion-safe:animate-spin" />}
      {failed && <span className="shrink-0 text-dp-danger">{t.failed}</span>}
    </div>
  );
}

/** How a request ended, as its line in the transcript says it: still waiting, allowed, denied, or let go unanswered. */
function requestOutcome(chat: ChatState, requestId: string): "waiting" | "allowed" | "denied" | "unanswered" {
  if (pendingApprovals(chat).some((approval) => approval.id === requestId)) return "waiting";
  const approval = chat.approvals[requestId];
  if (!approval) return "waiting";
  if (approval.status === "resolved" && approval.decision === "accept") return "allowed";
  if (approval.status === "resolved" && approval.decision === "decline") return "denied";
  return "unanswered";
}

/** The transcript's record of a request, where it was asked: one quiet line, its card being pinned below the list. */
function RequestLine({ request, chat }: { request: ChatRequestLine; chat: ChatState }) {
  const t = useMessages(engineMessages).request;
  const outcome = requestOutcome(chat, request.requestId);
  const what = approvalLine({ id: request.requestId, kind: request.requestKind, status: "pending", ...(request.prompt ? { prompt: request.prompt } : {}) });
  return (
    <div data-chat-request={outcome} title={request.prompt} className="flex min-w-0 items-center gap-1.5 text-xs text-dp-text-2">
      <ShieldQuestion aria-hidden className="size-3 shrink-0" />
      <span className="min-w-0 truncate">{what}</span>
      <span className={cn("shrink-0", outcome === "waiting" ? "text-dp-wait" : "text-dp-text-3")}>{t[outcome]}</span>
    </div>
  );
}

/** The oldest request the agent waits on, pinned above the field; the others wait their turn in the same place. */
function PinnedApproval({ nodeId, approval, more }: { nodeId: string; approval: ChatApproval; more: number }) {
  const t = useMessages(engineMessages);
  return (
    <div data-pinned-approval="" className="flex shrink-0 flex-col gap-1 border-t border-dp-line px-3 pt-2">
      <ApprovalCard key={approval.id} nodeId={nodeId} approval={approval} />
      {more > 0 && <p className="text-xs text-dp-text-2">{t.moreWaiting(more)}</p>}
    </div>
  );
}

/** What was sent and waits its turn: out of the conversation until the agent takes it up, so it is never read as answered. */
function QueuedLines({ chat }: { chat: ChatState }) {
  const t = useMessages(engineMessages).queued;
  const queued = useMemo(() => queuedMessages(chat), [chat]);
  if (queued.length === 0) return null;
  return (
    <ul aria-label={t.label} className="flex max-h-24 shrink-0 flex-col gap-0.5 overflow-y-auto border-t border-dp-line px-3 pt-2 text-xs text-dp-text-2">
      {queued.map((message) => (
        <li key={message.messageId} className="flex gap-1.5">
          <span className="shrink-0">{message.held ? t.held : t.next}</span>
          <span className="truncate text-dp-text">{message.text}</span>
        </li>
      ))}
    </ul>
  );
}

/** What the agent asks leave for, named, with Allow and Deny. Answered, it waits for the engine to settle it. */
function ApprovalCard({ nodeId, approval }: { nodeId: string; approval: ChatApproval }) {
  const t = useMessages(engineMessages).approval;
  const [sending, setSending] = useState(false);
  const title = approval.kind === "file-change" ? t.fileChange : approval.kind === "command" ? t.command : t.other;
  const answer = (decision: "accept" | "decline") => {
    setSending(true);
    void answerApproval(nodeId, approval.id, decision).then((reached) => {
      if (!reached) setSending(false);
    });
  };
  return (
    <div data-approval={approval.kind} role="group" aria-label={title} className="flex flex-col gap-1.5 rounded-md border border-dp-wait bg-dp-card px-2.5 py-2">
      <p className="text-(length:--text-ui) font-medium text-dp-text">{title}</p>
      {approval.prompt && <code className="block max-h-24 overflow-y-auto font-mono text-xs break-all whitespace-pre-wrap text-dp-text-2">{approval.prompt}</code>}
      <div className="flex items-center gap-1.5">
        <Button type="button" size="xs" disabled={sending} onClick={() => answer("accept")}>
          {t.allow}
        </Button>
        <Button type="button" size="xs" variant="outline" disabled={sending} onClick={() => answer("decline")}>
          {t.deny}
        </Button>
        {sending && <span className="text-xs text-dp-text-2">{t.sending}</span>}
      </div>
    </div>
  );
}

/** The most the field grows to before it scrolls: a few lines, the conversation keeps the room. */
const FIELD_MAX_PX = 128;

function Composer(props: { nodeId: string; name: string; phase: ChatPhase; fieldRef: RefObject<HTMLTextAreaElement | null>; onSend: () => void }) {
  const { nodeId, name, phase, fieldRef, onSend } = props;
  const t = useMessages(engineMessages);
  const draft = useChatDraft(nodeId);
  const active = phase === "running" || phase === "stopping";
  useLayoutEffect(() => {
    const field = fieldRef.current;
    if (!field) return;
    field.style.height = "auto";
    field.style.height = `${Math.min(field.scrollHeight, FIELD_MAX_PX)}px`;
  }, [draft, fieldRef]);
  return (
    <div className="flex shrink-0 items-end gap-1.5 border-t border-dp-line p-2">
      <textarea
        ref={fieldRef}
        rows={1}
        value={draft}
        aria-label={t.field(name)}
        placeholder={t.placeholder}
        spellCheck
        onChange={(event) => chatStore.getState().setDraft(nodeId, event.target.value)}
        className="min-h-7 flex-1 resize-none rounded-md border border-dp-line bg-dp-surface px-2 py-1 text-(length:--text-ui) leading-5 text-dp-text outline-none placeholder:text-dp-text-3 focus-visible:ring-2 focus-visible:ring-dp-accent/70"
      />
      {active && (
        <Button type="button" size="sm" variant="outline" disabled={phase === "stopping"} onClick={() => void stopChat(nodeId)}>
          {phase === "stopping" ? (
            t.stopping
          ) : (
            <>
              <Square aria-hidden />
              {t.stop}
            </>
          )}
        </Button>
      )}
      <Button type="button" size="icon-sm" aria-label={t.send} title={t.send} disabled={!draft.trim()} onClick={onSend}>
        <ArrowUp />
      </Button>
    </div>
  );
}
