import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useMessages } from "@/i18n";
import { claudeSessionsList, type ClaudeSession } from "@/ipc/claudeSessions";
import { t3HomeConnect } from "@/ipc/links";
import { toastError } from "@/lib/errorToast";
import { linkMessages } from "./messages";

/**
 * The card that connects it, read only: the steps to make a pairing code in the upstream app, and the field it is pasted in. Nothing is
 * reached before the person pastes one; Rust keeps only a read-only session (`src-tauri/src/t3_home.rs`).
 */
export function HomeConnect({ onConnected }: { onConnected: () => void }) {
  const t = useMessages(linkMessages).home;
  const [pasted, setPasted] = useState("");
  const [busy, setBusy] = useState(false);
  const connect = async () => {
    setBusy(true);
    try {
      await t3HomeConnect(pasted.trim());
      setPasted("");
      toast.success(t.connected);
      onConnected();
    } catch (error) {
      toastError(t.connectFailed, { error });
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="flex flex-col gap-2" data-home-connect="">
      <ol className="list-decimal pl-5 text-(length:--text-ui) leading-5 text-dp-text">
        {t.steps.map((step) => (
          <li key={step}>{step}</li>
        ))}
      </ol>
      <form
        className="flex gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          if (pasted.trim() && !busy) void connect();
        }}
      >
        {/* A password field: the code is a secret, never shown back or kept by the page. */}
        <Input type="password" autoComplete="off" value={pasted} aria-label={t.pasteLabel} placeholder={t.pasteLabel} onChange={(event) => setPasted(event.target.value)} />
        <Button type="submit" disabled={busy || !pasted.trim()}>
          {busy ? t.connecting : t.connect}
        </Button>
      </form>
    </section>
  );
}

/** The conversations the upstream app saved on this PC, to continue one by hand before the upstream app is connected. */
export function HomePick({ onPick }: { onPick: (sessionId: string) => Promise<boolean> }) {
  const t = useMessages(linkMessages).home;
  const [found, setFound] = useState<ClaudeSession[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  useEffect(() => {
    let gone = false;
    claudeSessionsList({ engines: true, limit: 20 }).then(
      (list) => !gone && setFound(list),
      () => !gone && setFound([]),
    );
    return () => {
      gone = true;
    };
  }, []);
  return (
    <section aria-label={t.pickTitle} className="flex flex-col gap-1">
      <h3 className="dp-label">{t.pickTitle}</h3>
      {found === null && <p className="text-sm text-dp-text-2">{t.loading}</p>}
      {found?.length === 0 && <p className="text-sm text-dp-text-2">{t.pickNone}</p>}
      {found?.map((session) => (
        <Button
          key={session.id}
          type="button"
          variant="ghost"
          disabled={busy !== null}
          data-session={session.id}
          className="h-auto w-full flex-col items-start gap-0.5 px-2 py-1.5 text-left font-normal"
          onClick={() => {
            setBusy(session.id);
            void onPick(session.id).finally(() => setBusy(null));
          }}
        >
          <span className="w-full truncate text-sm text-dp-text">{session.first ?? session.id}</span>
          {session.cwd && <span className="w-full truncate text-xs text-dp-text-2">{session.cwd}</span>}
        </Button>
      ))}
    </section>
  );
}
