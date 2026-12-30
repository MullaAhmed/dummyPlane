import { useEffect, useMemo, useState } from "react";
import { RotateCcw } from "lucide-react";
import { useStore } from "zustand";
import { Button } from "@/components/ui/button";
import { engineLink } from "@/engine/link";
import { useMessages } from "@/i18n";
import { toastError } from "@/lib/errorToast";
import { IconButton } from "@/shell/buttons";
import { bindKey, chatKeysStore, keyRows, keyWords, readChatKeys, recordedKey, resetKeys, type ChatKey, type ChatKeyRow } from "./chatKeys";
import { commandsMessages } from "./messages";

/** What waits for a press: an action, and which of its keys the press replaces (null: its first). */
type Recording = { command: string; old: ChatKey | null } | null;

/**
 * The Chat view's keys in the list of shortcuts, under its own name: a press on a key, then the keys wanted, changes it.
 * While one is recorded every key press is the recorder's: Escape keeps the old one.
 */
export function ShortcutsChatKeys() {
  const t = useMessages(commandsMessages).shortcutsWindow.chat;
  const bound = useStore(chatKeysStore, (s) => s.bound);
  const rows = useMemo(() => (bound ? keyRows(bound) : []), [bound]);
  const [recording, setRecording] = useState<Recording>(null);

  useEffect(() => {
    const stop = engineLink.onChange((link) => void (link.phase === "connected" && readChatKeys()));
    engineLink.want();
    void readChatKeys();
    return () => void stop();
  }, []);

  useEffect(() => {
    if (!recording) return;
    const onKey = (event: KeyboardEvent) => {
      event.preventDefault();
      event.stopImmediatePropagation();
      if (event.key === "Escape" && !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey) return setRecording(null);
      const key = recordedKey(event);
      if (key === null) return;
      setRecording(null);
      bindKey(recording.command, key, recording.old).catch((error: unknown) => toastError(t.failed, { error }));
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [recording, t]);

  const press = (row: ChatKeyRow, old: ChatKey | null) => {
    const now = recording?.command === row.command && recording.old === old;
    return (
      <Button
        key={old ? `${old.key} ${old.when}` : "none"}
        type="button"
        variant="ghost"
        size="xs"
        data-chat-key={row.command}
        aria-label={old ? t.change(row.label, keyWords(old.key)) : t.add(row.label)}
        aria-pressed={now}
        onClick={() => setRecording(now ? null : { command: row.command, old })}
        className={old && !now ? "font-mono text-xs font-normal text-dp-text-2" : "text-xs font-normal text-dp-text"}
      >
        {now ? t.press : old ? keyWords(old.key) : t.set}
      </Button>
    );
  };

  return (
    <section aria-label={t.title}>
      <h3 className="dp-label mb-1">{t.title}</h3>
      {!bound ? (
        <p className="text-(length:--text-ui) text-dp-text-2">{t.waiting}</p>
      ) : (
        <>
          <p aria-live="polite" className="text-xs text-dp-text-3 empty:hidden">
            {recording ? t.cancel : ""}
          </p>
          <ul>
            {rows.map((row) => (
              <li key={row.command} className="flex min-h-7 items-center justify-between gap-4 text-(length:--text-ui) text-dp-text">
                <span className="min-w-0">{row.label}</span>
                <span className="flex shrink-0 flex-wrap items-center justify-end gap-1">
                  {row.changed && (
                    <IconButton label={t.reset(row.label)} onClick={() => void resetKeys(row.command).catch((error: unknown) => toastError(t.failed, { error }))}>
                      <RotateCcw />
                    </IconButton>
                  )}
                  {row.keys.length > 0 ? row.keys.map((key) => press(row, key)) : press(row, null)}
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
