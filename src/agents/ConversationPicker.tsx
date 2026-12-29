import { useEffect, useState } from "react";
import { viewportCenter } from "@/agents/placement";
import type { Point } from "@/agents/terminals";
import { showNode } from "@/canvas/arrive";
import { canvasStore } from "@/canvas/canvasStore";
import { goToNode } from "@/commands/goToRun";
import { useUiRequest } from "@/commands/uiRequests";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import type { Conversation } from "@/engine/conversations";
import { engineMessages } from "@/engine/messages";
import { useMessages } from "@/i18n";
import { formatAgo } from "@/lib/format";
import { toastError } from "@/lib/errorToast";
import { offerCard } from "@/engine/offerCard";
import { linkMessages } from "@/links/messages";
import { nodesStore, terminalOf } from "@/store/nodes";
import { parseLink } from "@/links/t3Link";
import { currentWorkArea } from "@/shell/lane";
import { screenTabId } from "@/store/screen";

/** The engine's side, loaded when the picker is first opened: the app needs none of it before. */
const engine = () => import("@/engine/conversations");

/** How long typing rests before the list is read again. */
const QUIET_MS = 250;

/**
 * "Open a conversation…" (the ＋ menu, the palette): the engine's chats, then the conversations terminals saved, by words;
 * a pick opens it as a chat with its history where the menu was opened (`@/engine/conversations`), or shows the card that
 * has it already.
 */
export function ConversationPicker() {
  const t = useMessages(engineMessages).picker;
  const forLink = useMessages(linkMessages).palette;
  const forResume = useMessages(engineMessages).resume;
  /** The chat that asked (`/resume`): the pick is its own, not a new card. */
  const [chat, setChat] = useState<string | undefined>(undefined);
  const [at, setAt] = useState<Point | null | undefined>(undefined);
  /** Opened by "Open a link": the same picker, asking for a link first. */
  const [linkFirst, setLinkFirst] = useState(false);
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<Conversation[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  /** The messages are still searched: nothing found is not said yet. */
  const [searching, setSearching] = useState(false);
  const open = at !== undefined;
  useUiRequest("openConversation", (request) => {
    setAt(request.at ?? null);
    setChat(request.forChat);
    setQuery(request.words ?? "");
    setLinkFirst(request.link === true);
    return true;
  });
  useEffect(() => {
    if (!open) return;
    let gone = false;
    setFound(null);
    // The engine takes two letters at least.
    setSearching(query.trim().length > 1);
    const timer = setTimeout(() => {
      engine()
        .then(({ conversations }) => {
          let said: Conversation[] | null = null;
          // A chat takes those of its own folder, as `/resume` in its terminal lists.
          const folder = chat ? terminalOf(nodesStore.getState().nodes[chat])?.cwd : undefined;
          // Not the one it is on: `/resume` in a terminal lists the others too.
          const others = (list: Conversation[]) => (chat ? list.filter((one) => one.card?.nodeId !== chat) : list);
          return conversations({ words: query, limit: 30, ...(folder ? { folder } : {}), ...(chat ? { began: true as const } : {}) }, (all) => {
            const list = others(all);
            said = list;
            if (gone) return;
            setFound(list);
            setSearching(false);
          }).then((titles) => said ?? others(titles));
        })
        .then(
        (list) => !gone && setFound(list),
        (error: unknown) => {
          if (gone) return;
          setSearching(false);
          setFound([]);
          toastError(t.readFailed, { error });
        },
      );
    }, QUIET_MS);
    return () => {
      gone = true;
      clearTimeout(timer);
    };
  }, [open, query, chat, t.readFailed]);

  /** An upstream thread link typed or pasted in the search opens its thread (`@/links/openLink`), and the picker closes. */
  const search = (text: string) => {
    if (!parseLink(text)) return setQuery(text);
    setAt(undefined);
    void import("@/links/openLink").then(({ openLinkText }) => openLinkText(text, "person"));
  };

  const pick = async (conversation: Conversation) => {
    if (chat) {
      setBusy(conversation.id);
      const { switchChat } = await import("@/engine/switchConversation");
      const done = await switchChat(chat, conversation.kind === "chat" ? { thread: conversation.id } : { session: conversation.id });
      setBusy(null);
      if (!done.ok) return void toastError(forResume.failed, { error: done.why, ...offerCard(done.card) });
      setAt(undefined);
      return showNode(chat);
    }
    const workspaceId = screenTabId();
    if (!workspaceId) return;
    setBusy(conversation.id);
    const center = at ?? viewportCenter(canvasStore.getState().view, currentWorkArea());
    const { openConversation } = await engine();
    const opened = await openConversation(conversation.kind === "chat" ? { thread: conversation.id } : { session: conversation.id }, { workspaceId, center });
    setBusy(null);
    if (!opened.ok) {
      if (opened.card) showNode(opened.card);
      toastError(t.failed, { error: opened.why });
      return;
    }
    setAt(undefined);
    // On another canvas, or one just opened again: it is gone to once its canvas is on screen.
    if (opened.workspaceId !== workspaceId) goToNode(opened.workspaceId, opened.nodeId, conversation.title, true);
    else showNode(opened.nodeId);
  };

  const row = (conversation: Conversation) => {
    const folder = conversation.folder?.split(/[\\/]/).filter(Boolean).pop();
    const where = [
      conversation.at > 0 ? formatAgo(conversation.at) : "",
      folder,
      conversation.archived ? t.archived : "",
      conversation.card ? (conversation.card.closed ? t.onClosed(conversation.card.closed) : conversation.card.terminal ? t.inTerminal(conversation.card.name) : t.onCanvas(conversation.card.name)) : "",
    ].filter(Boolean);
    return (
      <Button
        key={`${conversation.kind}:${conversation.id}`}
        type="button"
        variant="ghost"
        data-conversation={conversation.id}
        disabled={busy !== null}
        onClick={() => void pick(conversation)}
        className="h-auto w-full flex-col items-start gap-0.5 px-2 py-1.5 text-left font-normal"
      >
        <span className="w-full truncate text-sm text-dp-text">{conversation.title}</span>
        {conversation.line && <span className="w-full truncate text-xs text-dp-text-2">{conversation.line}</span>}
        {where.length > 0 && <span className="w-full truncate text-xs text-dp-text-2">{where.join(" · ")}</span>}
      </Button>
    );
  };
  const chats = (found ?? []).filter(({ kind }) => kind === "chat");
  const sessions = (found ?? []).filter(({ kind }) => kind === "session");
  return (
    <Dialog open={open} onOpenChange={(next) => !next && setAt(undefined)}>
      {/* Opened by a request (the ＋ menu's row, the palette): at once, as every overlay a request opens. */}
      <DialogContent instant className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{chat ? forResume.title : linkFirst ? forLink.title : t.title}</DialogTitle>
          <DialogDescription>{chat ? forResume.description : t.description}</DialogDescription>
        </DialogHeader>
        <DialogBody className="flex max-h-[60vh] flex-col gap-2">
          <Input autoFocus value={query} placeholder={linkFirst ? forLink.hint : t.search} aria-label={t.search} onChange={(event) => search(event.target.value)} />
          <div className="min-h-0 flex-1 overflow-y-auto">
            {(found === null || (searching && found.length === 0)) && <p className="px-2 py-1 text-sm text-dp-text-2">{t.reading}</p>}
            {!searching && found !== null && found.length === 0 && <p className="px-2 py-1 text-sm text-dp-text-2">{t.none}</p>}
            {chats.length > 0 && (
              <section aria-label={t.chats}>
                <h3 className="dp-label px-2 pt-1">{t.chats}</h3>
                {chats.map(row)}
              </section>
            )}
            {sessions.length > 0 && (
              <section aria-label={t.sessions}>
                <h3 className="dp-label px-2 pt-2">{t.sessions}</h3>
                {sessions.map(row)}
              </section>
            )}
          </div>
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}
