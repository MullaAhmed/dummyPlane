import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { Archive, Trash2, X } from "lucide-react";
import { useStore } from "zustand";
import { closeCards, closeCardsOf } from "@/chat/closeCards";
import { confirmAction } from "@/components/confirm";
import { Button } from "@/components/ui/button";
import { bringCardsBack, standingCards } from "@/engine/archivedCards";
import { engineLink } from "@/engine/link";
import type { ListChat } from "@/engine/manage/chat";
import { archivedChats, chatChanges, loadArchive } from "@/engine/manage/live";
import { shellStore } from "@/engine/roster";
import { useMessages } from "@/i18n";
import { formatClock } from "@/i18n/format";
import { toastError } from "@/lib/errorToast";
import { IconButton } from "@/shell/buttons";
import { settingsMessages } from "../messages";
import { EmptyPane, SettingRow, SettingsGroup } from "../parts";

/*
 * Settings > Archive: the chats put away, by project, the last first. "Take out" lists one again with its card; one whose
 * card still stands offers Close, and Delete once it is closed (as in the Chat view). Deleting asks first.
 */

type State = "reading" | "read" | "failed";

/** The archive, read when the engine is reached, and the cards of its chats that still stand. */
function useArchive() {
  const [state, setState] = useState<State>("reading");
  const [cards, setCards] = useState<ReadonlyMap<string, string>>(new Map());
  const [asked, setAsked] = useState(0);
  const view = useSyncExternalStore(chatChanges.subscribe, chatChanges.view);
  useEffect(() => {
    let over = false;
    const read = () =>
      loadArchive().then(
        () => !over && setState("read"),
        (error: unknown) => {
          console.warn("archive not read", error);
          if (!over) setState("failed");
        },
      );
    const stop = engineLink.onChange((link) => void (link.phase === "connected" && read()));
    engineLink.want();
    if (engineLink.connection) void read();
    return () => {
      over = true;
      stop();
    };
  }, [asked]);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `view` is what the archive is read from
  const chats = useMemo(() => archivedChats(), [view]);
  const ids = chats.map((chat) => chat.id).join("\n");
  const readCards = () =>
    standingCards(ids === "" ? [] : ids.split("\n")).then(
      (found) => setCards(new Map(found.map(({ threadId, nodeId }) => [threadId, nodeId]))),
      (error: unknown) => console.warn("the cards of archived chats not looked for", error),
    );
  // eslint-disable-next-line react-hooks/exhaustive-deps -- read again when the listed chats change
  useEffect(() => void readCards(), [ids]);
  return { state, chats, cards, retry: () => (setState("reading"), setAsked((n) => n + 1)), readCards };
}

/** What the engine refused, in its words. */
function refusals(refused: readonly { words: string }[], failed: string) {
  if (refused.length > 0) toastError(failed, { error: new Error([...new Set(refused.map(({ words }) => words))].join("\n")) });
}

function Row({ chat, card, readCards }: { chat: ListChat; card: string | undefined; readCards: () => void }) {
  const t = useMessages(settingsMessages).archive;
  const takeOut = async () => {
    const { done, refused } = await chatChanges.change([chat.id], { type: "unarchive" });
    await bringCardsBack(done).catch((error: unknown) => console.warn("the card of a chat taken out did not come back", error));
    refusals(refused, t.failed);
  };
  const remove = async () => {
    if (!(await confirmAction({ title: t.deleteTitle, description: t.deleteBody, confirm: t.delete, cancel: t.cancel, destructive: true }))) return;
    const { done, refused } = await chatChanges.change([chat.id], { type: "delete" });
    void closeCardsOf(done);
    refusals(refused, t.failed);
  };
  const when = chat.archivedAt ? t.since(formatClock(Date.parse(chat.archivedAt), Date.now())) : "";
  return (
    <SettingRow
      data-archived={chat.id}
      label={chat.title}
      hint={[when, chat.branch].filter(Boolean).join(" · ")}
      labels={false}
      control={() => (
        <div className="flex items-center gap-2">
          <Button type="button" variant="outline" size="sm" aria-label={t.takeOutOf(chat.title)} onClick={() => void takeOut()}>
            {t.takeOut}
          </Button>
          {card ? (
            <IconButton
              label={t.closeOf(chat.title)}
              onClick={() => {
                closeCards([card]);
                readCards();
              }}
            >
              <X />
            </IconButton>
          ) : (
            <IconButton label={t.deleteOf(chat.title)} onClick={() => void remove()}>
              <Trash2 />
            </IconButton>
          )}
        </div>
      )}
    />
  );
}

export default function ArchiveSection() {
  const t = useMessages(settingsMessages).archive;
  const { state, chats, cards, retry, readCards } = useArchive();
  const projects = useStore(shellStore, (s) => s.shell.projects);
  if (chats.length === 0) {
    return (
      <EmptyPane
        icon={Archive}
        title={state === "failed" ? t.unread : state === "reading" ? t.reading : t.none}
        actions={
          state === "failed" && (
            <Button type="button" variant="outline" size="sm" onClick={retry}>
              {t.retry}
            </Button>
          )
        }
      >
        {state === "read" && t.noneHint}
      </EmptyPane>
    );
  }
  const byProject = new Map<string, ListChat[]>();
  for (const chat of chats) byProject.set(chat.projectId, [...(byProject.get(chat.projectId) ?? []), chat]);
  return (
    <>
      {[...byProject].map(([projectId, of]) => (
        <SettingsGroup key={projectId} label={projects[projectId]?.title ?? t.elsewhere} count={of.length}>
          {of.map((chat) => (
            <Row key={chat.id} chat={chat} card={cards.get(chat.id)} readCards={readCards} />
          ))}
        </SettingsGroup>
      ))}
    </>
  );
}
