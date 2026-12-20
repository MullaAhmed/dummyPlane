import { useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import type { Change } from "@/engine/manage/change";
import { customSnooze } from "@/engine/manage/snooze";
import { useMessages } from "@/i18n";
import { AccentButton, QuietButton } from "@/shell/buttons";
import type { Asking } from "./ChatListMenu";
import { chatListMessages } from "./messages";
import type { ChatListShown } from "./shown";

/** The longest name the engine takes for a group, and a tag of the same length; a title may be longer. */
const NAME_MAX = 80;
const TITLE_MAX = 200;

interface Props {
  asking: Asking;
  shown: Pick<ChatListShown, "chatOf" | "cardsOf">;
  change: (ids: readonly string[], change: Change) => void;
  close: () => void;
}

/** What a change asks before it is made: a name, a time, or a yes to what cannot be undone. */
export function ChatListDialog({ asking: { about, ids }, shown, change, close }: Props) {
  const t = useMessages(chatListMessages);
  const done = (made: Change) => {
    close();
    change(ids, made);
  };
  if (about === "delete") {
    return (
      <Frame title={t.delete.title(ids.length)} body={t.delete.body(shown.cardsOf(ids))} close={close}>
        <Button variant="destructive" size="lg" onClick={() => done({ type: "delete" })}>
          {t.delete.confirm}
        </Button>
      </Frame>
    );
  }
  if (about === "snooze") return <SnoozeUntil close={close} pick={(until) => done({ type: "snooze", until })} />;
  if (about === "rename") return <Named {...t.rename} start={shown.chatOf(ids[0])?.title ?? ""} max={TITLE_MAX} close={close} confirmed={(title) => done({ type: "rename", title })} />;
  if (about === "tag") return <Named {...t.tag} max={NAME_MAX} close={close} confirmed={(tag) => done({ type: "tag", tag, tagged: true })} />;
  return <Named {...t.group} max={NAME_MAX} close={close} confirmed={(name) => done({ type: "group", group: { id: crypto.randomUUID(), name } })} />;
}

function Frame({ title, body, close, fields, children }: { title: string; body?: string; close: () => void; fields?: ReactNode; children: ReactNode }) {
  const t = useMessages(chatListMessages);
  return (
    <Dialog open onOpenChange={(open) => !open && close()}>
      <DialogContent showCloseButton={false} className="sm:max-w-sm" {...(body ? {} : { "aria-describedby": undefined })}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {body && <DialogDescription>{body}</DialogDescription>}
        </DialogHeader>
        {fields}
        <DialogFooter>
          <QuietButton onClick={close}>{t.cancel}</QuietButton>
          {children}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Named({ title, label, confirm, start = "", max, close, confirmed }: { title: string; label: string; confirm: string; start?: string; max: number; close: () => void; confirmed: (name: string) => void }) {
  const [name, setName] = useState(start);
  const kept = name.trim();
  const ready = kept !== "" && kept !== start;
  return (
    <Frame
      title={title}
      close={close}
      fields={
        <Input
          autoFocus
          value={name}
          aria-label={label}
          placeholder={label}
          maxLength={max}
          onFocus={(event) => event.currentTarget.select()}
          onChange={(event) => setName(event.currentTarget.value)}
          onKeyDown={(event) => {
            // The Enter that ends an IME composition picks a candidate: it names nothing.
            if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
            event.preventDefault();
            if (ready) confirmed(kept);
          }}
        />
      }
    >
      <AccentButton size="lg" disabled={!ready} onClick={() => confirmed(kept)}>
        {confirm}
      </AccentButton>
    </Frame>
  );
}

const two = (value: number) => String(value).padStart(2, "0");

function SnoozeUntil({ pick, close }: { pick: (until: string) => void; close: () => void }) {
  const t = useMessages(chatListMessages).snooze;
  const [now] = useState(() => new Date());
  const [date, setDate] = useState(() => `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`);
  const [time, setTime] = useState("18:00");
  const until = customSnooze({ mode: "date", date, time }, new Date());
  return (
    <Frame
      title={t.title}
      close={close}
      fields={
        <div className="flex flex-col gap-2">
          <div className="flex gap-2">
            <Input autoFocus type="date" value={date} aria-label={t.date} onChange={(event) => setDate(event.currentTarget.value)} />
            <Input type="time" value={time} aria-label={t.time} onChange={(event) => setTime(event.currentTarget.value)} />
          </div>
          {until === null && (
            <p role="status" className="text-xs text-dp-wait">
              {t.past}
            </p>
          )}
        </div>
      }
    >
      <AccentButton size="lg" disabled={until === null} onClick={() => until !== null && pick(until)}>
        {t.confirm}
      </AccentButton>
    </Frame>
  );
}
