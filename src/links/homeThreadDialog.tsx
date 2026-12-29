import { useEffect, useState } from "react";
import { createStore, useStore } from "zustand";
import { viewportCenter } from "@/agents/placement";
import { canvasStore } from "@/canvas/canvasStore";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { messages, useMessages } from "@/i18n";
import { toastError } from "@/lib/errorToast";
import { nodesStore, terminalOf } from "@/store/nodes";
import { Markdown } from "@/openui/plainParts";
import { currentWorkArea } from "@/shell/lane";
import { HomeConnect, HomePick } from "./homeConnect";
import type { HomeThread } from "./homeThread";
import { linkMessages } from "./messages";
import { showChatThread } from "./showChat";
import type { T3ThreadRef } from "./t3Link";

/** The thread of the person's own upstream app on screen, if one is, and whether the upstream app is connected to read it. */
const homeStore = createStore<{ shown: { ref: T3ThreadRef; workspaceId: string; connected: boolean } | null }>()(() => ({ shown: null }));

export function openHomeThread(ref: T3ThreadRef, workspaceId: string, connected: boolean): void {
  homeStore.setState({ shown: { ref, workspaceId, connected } });
}

const close = () => homeStore.setState({ shown: null });

/** Carries Claude session `sessionId` of the person's own upstream app over, as "Continue as chat" does; true once shown. */
export async function continueHome(sessionId: string, workspaceId: string): Promise<boolean> {
  const { openConversation } = await import("@/engine/conversations");
  const opened = await openConversation({ session: sessionId, home: true }, { workspaceId, center: viewportCenter(canvasStore.getState().view, currentWorkArea()) });
  if (!opened.ok) {
    toastError(messages(linkMessages).home.failed, { next: opened.why });
    return false;
  }
  close();
  const threadId = terminalOf(nodesStore.getState().nodes[opened.nodeId])?.engine?.threadId;
  if (threadId) await showChatThread(threadId);
  return true;
}

/**
 * A thread of the person's own upstream app (`./homeThread.ts`): read-only once the upstream app is connected, with "Continue in
 * dummyPlane", refused while it runs there; before that, how to connect it and its conversation picked by hand.
 */
export function HomeThreadDialog() {
  const t = useMessages(linkMessages).home;
  const shown = useStore(homeStore, (s) => s.shown);
  return (
    <Dialog open={shown !== null} onOpenChange={(next) => !next && close()}>
      <DialogContent instant className="sm:max-w-xl" data-home-thread="">
        {shown && (shown.connected ? <HomeRead shown={shown} /> : <HomeUnread shown={shown} onConnected={() => homeStore.setState({ shown: { ...shown, connected: true } })} />)}
        {!shown && <DialogTitle className="sr-only">{t.title}</DialogTitle>}
      </DialogContent>
    </Dialog>
  );
}

type Shown = { ref: T3ThreadRef; workspaceId: string };

function HomeUnread({ shown, onConnected }: { shown: Shown; onConnected: () => void }) {
  const t = useMessages(linkMessages).home;
  return (
    <>
      <DialogHeader>
        <DialogTitle>{t.connectTitle}</DialogTitle>
        <DialogDescription>{t.connectWhy}</DialogDescription>
      </DialogHeader>
      <DialogBody className="flex max-h-[60vh] flex-col gap-4 overflow-y-auto">
        <HomeConnect onConnected={onConnected} />
        <HomePick onPick={(sessionId) => continueHome(sessionId, shown.workspaceId)} />
      </DialogBody>
    </>
  );
}

function HomeRead({ shown }: { shown: Shown }) {
  const t = useMessages(linkMessages).home;
  const [thread, setThread] = useState<HomeThread | null | "loading" | "failed" | "refused">("loading");
  const [connecting, setConnecting] = useState(false);
  /** Read again each time the upstream app is connected anew. */
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let gone = false;
    setThread("loading");
    void import("./homeThread").then(({ readHomeThread }) =>
      readHomeThread(shown.ref.threadId).then(
        (read) => !gone && setThread(read),
        (error: unknown) => {
          if (gone) return;
          setThread("failed");
          toastError(t.failed, { error });
        },
      ),
    );
    return () => {
      gone = true;
    };
  }, [shown.ref.threadId, t.failed, attempt]);
  const read = typeof thread === "object" ? thread : null;
  const why = read === null ? null : read.running ? t.live : !read.sessionId ? t.noConversation : null;
  const carry = async (sessionId: string) => {
    setBusy(true);
    await continueHome(sessionId, shown.workspaceId);
    setBusy(false);
  };
  return (
    <>
      <DialogHeader>
        <DialogTitle>{read?.title || t.title}</DialogTitle>
        <DialogDescription>{t.readOnly}</DialogDescription>
      </DialogHeader>
      <DialogBody className="flex max-h-[55vh] flex-col gap-3 overflow-y-auto">
        {thread === "loading" && <p className="text-sm text-dp-text-2">{t.loading}</p>}
        {(thread === "failed" || thread === null) && <p className="text-sm text-dp-text-2">{t.failed}</p>}
        {read?.messages.map((message, index) => (
          <div key={index} data-role={message.role} className={message.role === "user" ? "rounded-md bg-dp-surface px-2 py-1.5" : undefined}>
            <Markdown text={message.text} compact />
          </div>
        ))}
        {thread === "refused" && <p className="text-sm text-dp-text-2">{t.refused}</p>}
        {thread === "refused" &&
          (connecting ? (
            <HomeConnect
              onConnected={() => {
                setConnecting(false);
                setAttempt((n) => n + 1);
              }}
            />
          ) : (
            <Button type="button" className="self-start" onClick={() => setConnecting(true)}>
              {t.again}
            </Button>
          ))}
      </DialogBody>
      <DialogFooter>
        {why && <span className="mr-auto self-center text-xs text-dp-text-2">{why}</span>}
        <Button type="button" variant="ghost" onClick={close}>
          {t.close}
        </Button>
        <Button type="button" disabled={busy || !read?.sessionId || read.running} onClick={() => read?.sessionId && void carry(read.sessionId)}>
          {busy ? t.continuing : t.continue}
        </Button>
      </DialogFooter>
    </>
  );
}
