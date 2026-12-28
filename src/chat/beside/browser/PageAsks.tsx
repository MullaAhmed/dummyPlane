/*
 * What a page asks of the person, drawn over its picture: its alerts and questions, a sign-in, a native list, a file
 * to give it, a file it offers. The page's words are shown as plain text under its site's name, so no page passes for
 * dummyPlane, and nothing typed into a sign-in is kept.
 */
import { useEffect, useLayoutEffect, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from "react";
import { InlineProblem } from "@/components/InlineProblem";
import { Input } from "@/components/ui/input";
import { downloadFile, uploadFiles } from "@/engine/browser/live";
import type { PreviewStreamControl, PreviewStreamDownload, PreviewStreamFileChooser, PreviewStreamInput, PreviewStreamSelectMenu } from "@/engine/browser/stream";
import { useMessages } from "@/i18n";
import { holdAnswers } from "@/lib/answerHold";
import { logError } from "@/lib/errorToast";
import { useAnswerHold } from "@/lib/useAnswerHold";
import { cn } from "@/lib/utils";
import { AccentButton, QuietButton } from "@/shell/buttons";
import { browserMessages } from "./messages";
import { bytes } from "./sizes";

/** A box over the picture: opaque, as it hides what is under it. */
export const OVER = "dp-solid-ground rounded-lg border border-dp-line bg-dp-surface p-3 shadow-dp";

/** Keys typed into a box over the page are the box's: neither the page's, the pane's nor the canvas's. */
const keep = (event: KeyboardEvent) => event.stopPropagation();

export function PageDialog({
  dialog,
  site,
  mine,
  takesKeyboard,
  onAnswer,
  onTakeOver,
  details,
}: {
  dialog: NonNullable<PreviewStreamControl["dialog"]>;
  site: string | null;
  /** The person holds the tab, so may answer. */
  mine: boolean;
  /** The person was typing into the page when it asked: the keyboard follows. */
  takesKeyboard: () => boolean;
  onAnswer: (input: PreviewStreamInput) => void;
  onTakeOver?: () => void;
  /** Said by the app under the title: where a sign-in comes from. */
  details?: ReactNode;
}) {
  const t = useMessages(browserMessages);
  const auth = dialog.authChallengeId !== undefined;
  const [text, setText] = useState(dialog.defaultValue);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const box = useRef<HTMLFormElement>(null);
  // A page can ask again at once, and the keyboard goes to OK by itself.
  useLayoutEffect(() => (box.current ? holdAnswers(box.current) : undefined), []);
  useEffect(() => {
    if (takesKeyboard()) box.current?.querySelector<HTMLElement>("input, button[type='submit']")?.focus();
  }, []);
  const name = site ?? t.thisPage;
  const leaving = dialog.type === "beforeunload";
  const title = auth ? t.asksSignIn(name) : t.says(name);
  const answer = (accept: boolean) => {
    onAnswer({
      type: "dialog",
      accept,
      ...(auth ? { authChallengeId: dialog.authChallengeId, ...(accept ? { username, password } : {}) } : {}),
      ...(accept && dialog.type === "prompt" ? { promptText: text } : {}),
    });
    setUsername("");
    setPassword("");
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    answer(true);
  };
  return (
    <form
      ref={box}
      role="alertdialog"
      aria-label={title}
      data-page-dialog={auth ? "auth" : dialog.type}
      autoComplete="off"
      onSubmit={submit}
      onKeyDown={(event) => {
        keep(event);
        if (event.key === "Escape" && mine) {
          event.preventDefault();
          answer(dialog.type === "alert");
        }
      }}
      className={cn(OVER, "flex max-h-full w-full max-w-sm flex-col gap-2 text-(length:--text-ui) leading-5 text-dp-text")}
    >
      <p className="font-medium break-all">{title}</p>
      {details}
      {!auth && <p className="max-h-32 overflow-y-auto break-words whitespace-pre-wrap">{leaving ? t.leaveAsk : dialog.message}</p>}
      {mine && dialog.type === "prompt" && <Input aria-label={t.answer} value={text} onChange={(event) => setText(event.target.value)} />}
      {mine && auth && (
        <>
          <Input aria-label={t.username} placeholder={t.username} autoComplete="off" value={username} onChange={(event) => setUsername(event.target.value)} />
          <Input aria-label={t.password} placeholder={t.password} type="password" autoComplete="new-password" value={password} onChange={(event) => setPassword(event.target.value)} />
        </>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        {mine ? (
          <>
            {dialog.type !== "alert" && <QuietButton onClick={() => answer(false)}>{leaving ? t.stay : t.cancel}</QuietButton>}
            <AccentButton type="submit">{auth ? t.signIn : leaving ? t.leavePage : t.ok}</AccentButton>
          </>
        ) : (
          onTakeOver && <QuietButton onClick={onTakeOver}>{t.takeOver}</QuietButton>
        )}
      </div>
    </form>
  );
}

/** A `<select>` the person pressed: its options, at the page's place for it. */
export function PageSelect({
  menu,
  left,
  top,
  onPick,
  onClose,
}: {
  menu: PreviewStreamSelectMenu;
  left: number;
  top: number;
  onPick: (index: number) => void;
  onClose: () => void;
}) {
  const t = useMessages(browserMessages);
  const list = useRef<HTMLDivElement>(null);
  const rows = () => [...(list.current?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)") ?? [])];
  useEffect(() => {
    (list.current?.querySelector<HTMLElement>("[aria-selected='true']:not(:disabled)") ?? rows()[0])?.focus();
  }, []);
  return (
    <div
      ref={list}
      role="listbox"
      aria-label={t.options}
      data-page-select=""
      onKeyDown={(event) => {
        keep(event);
        if (event.key === "Escape" || event.key === "Tab") {
          event.preventDefault();
          return onClose();
        }
        const step = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
        if (!step) return;
        event.preventDefault();
        const all = rows();
        all[(all.indexOf(document.activeElement as HTMLButtonElement) + step + all.length) % all.length]?.focus();
      }}
      style={{ left, top }}
      className={cn(OVER, "absolute z-20 flex max-h-56 max-w-72 min-w-40 flex-col overflow-y-auto p-1")}
    >
      {menu.options.map((option, index) => (
        <button
          key={index}
          type="button"
          role="option"
          aria-selected={index === menu.selectedIndex}
          disabled={option.disabled}
          onClick={() => onPick(index)}
          className={cn(
            "shrink-0 truncate rounded-md px-2 py-1 text-left text-(length:--text-ui) text-dp-text outline-none hover:bg-dp-hover focus-visible:bg-dp-hover focus-visible:ring-1 focus-visible:ring-dp-accent/70 focus-visible:ring-inset disabled:text-dp-text-3",
            index === menu.selectedIndex && "bg-dp-accent-soft",
          )}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

/** `asked`: what its buttons answer, the next of which takes its place (`@/lib/answerHold`). */
export function Bar({ children, asked = null, ...data }: { children: ReactNode; asked?: string | null } & { [key: `data-${string}`]: string }) {
  const hold = useAnswerHold(asked);
  return (
    <div ref={hold} {...data} role="group" onKeyDown={keep} className={cn(OVER, "flex w-full flex-wrap items-center gap-2 py-2 text-(length:--text-ui) text-dp-text")}>
      {children}
    </div>
  );
}

/** The page asks for a file: the person picks it, or none. */
export function FileAsk({ chooser, onDone }: { chooser: PreviewStreamFileChooser; onDone: () => void }) {
  const t = useMessages(browserMessages);
  const field = useRef<HTMLInputElement>(null);
  const [failed, setFailed] = useState<unknown>();
  const give = (files: File[]) =>
    uploadFiles(chooser, files).then(onDone, (error: unknown) => {
      logError("the page did not get the files", error);
      setFailed(error);
    });
  return (
    <Bar data-page-file="">
      <p className="min-w-0 flex-1">{chooser.multiple ? t.filesAsk : t.fileAsk}</p>
      <QuietButton onClick={() => void give([])}>{t.cancel}</QuietButton>
      <AccentButton onClick={() => field.current?.click()}>{chooser.multiple ? t.chooseFiles : t.chooseFile}</AccentButton>
      <input
        ref={field}
        type="file"
        hidden
        multiple={chooser.multiple}
        accept={chooser.accept}
        onChange={(event) => {
          const files = [...(event.target.files ?? [])];
          event.target.value = "";
          if (files.length > 0) void give(files);
        }}
      />
      {failed !== undefined && <InlineProblem place="row" title={t.uploadFailed} error={failed} className="w-full" />}
    </Bar>
  );
}

type SaveHandle = { createWritable: () => Promise<{ write: (data: Blob) => Promise<void>; close: () => Promise<void> }> };
type Picker = (options: { suggestedName?: string }) => Promise<SaveHandle>;

/**
 * Saves a file a page offered where the person chooses, and never opens it. The save window is asked for first, while
 * the click still counts as the person's.
 */
async function save(download: PreviewStreamDownload): Promise<void> {
  const name = download.fileName.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_").replace(/^\.+|[. ]+$/g, "") || "download";
  const picker = (window as { showSaveFilePicker?: Picker }).showSaveFilePicker;
  if (picker) {
    const handle = await picker.call(window, { suggestedName: name });
    const file = await handle.createWritable();
    await file.write(await downloadFile(download));
    await file.close();
    return;
  }
  const url = URL.createObjectURL(await downloadFile(download));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export function DownloadOffer({ download, onDone }: { download: PreviewStreamDownload; onDone: () => void }) {
  const t = useMessages(browserMessages);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<unknown>();
  return (
    <Bar data-page-download="">
      <p className="min-w-0 flex-1 truncate" title={download.fileName}>
        {download.fileName} <span className="font-mono text-xs text-dp-text-2">{bytes(download.sizeBytes)}</span>
      </p>
      <QuietButton onClick={onDone}>{t.discard}</QuietButton>
      <AccentButton
        disabled={busy}
        onClick={() => {
          setBusy(true);
          setFailed(undefined);
          save(download).then(onDone, (error: unknown) => {
            setBusy(false);
            // The person closed the save window: the file is still offered.
            if ((error as { name?: string } | null)?.name === "AbortError") return;
            logError("a downloaded file was not saved", error);
            setFailed(error);
          });
        }}
      >
        {t.save}
      </AccentButton>
      {failed !== undefined && <InlineProblem place="row" title={t.downloadFailed} error={failed} className="w-full" />}
    </Bar>
  );
}
