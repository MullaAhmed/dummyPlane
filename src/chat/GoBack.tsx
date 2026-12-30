import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import type { Read } from "@/engine/code/calls";
import type { RestoreFile, RestoreList } from "@/engine/code/restore";
import { useMessages } from "@/i18n";
import { chatMessages } from "./messages";

/**
 * Scrolls the conversation, and nothing else (the canvas scrolls nodes too), until `question` shows down to its buttons,
 * never past its title. The card may be drawn at any zoom.
 */
function showWhole(question: HTMLElement) {
  let log = question.parentElement;
  while (log && !/auto|scroll/.test(getComputedStyle(log).overflowY)) log = log.parentElement;
  if (!log) return;
  const view = log.getBoundingClientRect();
  const box = question.getBoundingClientRect();
  const under = Math.min(box.bottom - view.bottom, box.top - view.top);
  if (under > 0) log.scrollTop += under / (view.height / log.offsetHeight || 1) + 8;
}

/** The most files that would be deleted a question names. */
const NAMED = 5;

/** A heading and the files under it, the first few by name. */
function Named({ head, files }: { head: string; files: readonly RestoreFile[] }) {
  const t = useMessages(chatMessages).back;
  return (
    <>
      <p>{head}</p>
      <ul className="mt-0.5 font-mono break-all text-dp-text">
        {files.slice(0, NAMED).map((file) => (
          <li key={file.path}>{file.path}</li>
        ))}
      </ul>
      {files.length > NAMED && <p>{t.more(files.length - NAMED)}</p>}
    </>
  );
}

/**
 * Asked before the chat loses what came after a message: what goes, and what stays. The Chat view's page asks the same
 * question with the same two answers. Where the files can be put back (`read`), those it would delete are named first,
 * and it cannot be pressed until they are read: a file Git does not have is gone for good.
 */
export function GoBack({ go, read, close }: { go: (restoreFiles: boolean) => Promise<boolean>; read: (() => Promise<Read<RestoreList>>) | null; close: () => void }) {
  const t = useMessages(chatMessages).back;
  const [going, setGoing] = useState(false);
  // As the question opened: the list is of that moment's files.
  const [first] = useState(() => read);
  const [list, setList] = useState<Read<RestoreList> | null>(null);
  useEffect(() => {
    if (!first) return;
    let alive = true;
    first().then(
      (next) => alive && setList(next),
      () => alive && setList({ ok: false, message: "" }),
    );
    return () => {
      alive = false;
    };
  }, [first]);
  const box = useRef<HTMLDivElement>(null);
  // As it opens, and again once its files are named: it grows then.
  useLayoutEffect(() => {
    if (box.current) showWhole(box.current);
  }, [list]);
  const confirm = (restoreFiles: boolean) => {
    setGoing(true);
    // Done, the message itself is gone, and this with it.
    void go(restoreFiles).then(
      (done) => {
        if (!done) close();
      },
      () => close(),
    );
  };
  const deleted = list?.ok ? list.value.deleted : [];
  // What a turn made goes for certain; the rest only if it was not there then.
  const sure = deleted.filter((file) => file.sure);
  const unsure = deleted.filter((file) => !file.sure);
  // Where they can be put back is known once the list is read: until then neither is said.
  const what = !first ? t.whatStay : list === null ? t.what : list.ok ? t.whatFiles : list.reason === "shared" ? t.whatShared : t.whatStay;
  return (
    <div ref={box} data-chat-back="" role="group" aria-label={t.title} className="ml-auto max-w-[85%] rounded-lg border border-dp-line p-3">
      <p className="text-(length:--text-ui) font-medium text-dp-text">{t.title}</p>
      <p className="mt-0.5 text-(length:--text-ui) leading-5 text-dp-text-2">
        {what}
      </p>
      {first && (list === null || list.ok || list.reason !== "shared") && (
        <div data-back-files="" className="mt-2 text-xs leading-4 text-dp-text-2">
          {list === null && <p role="status">{t.reading}</p>}
          {list && !list.ok && <p role="status">{t.unread}</p>}
          {sure.length > 0 && <Named head={t.deletes(sure.length)} files={sure} />}
          {unsure.length > 0 && <Named head={sure.length > 0 ? t.mayAlsoDelete : t.mayDelete} files={unsure} />}
          {list?.ok && !list.value.complete && <p>{t.short}</p>}
        </div>
      )}
      <div className="mt-2 flex flex-wrap justify-end gap-2">
        <Button type="button" size="sm" variant="ghost" disabled={going} onClick={close}>
          {t.cancel}
        </Button>
        {list?.ok && (
          <Button type="button" size="sm" variant="destructive" disabled={going} onClick={() => confirm(true)}>
            {t.putBack}
          </Button>
        )}
        <Button type="button" size="sm" disabled={going} onClick={() => confirm(false)}>
          {t.confirm}
        </Button>
      </div>
    </div>
  );
}
