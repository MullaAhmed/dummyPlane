import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { Loader2 } from "lucide-react";
import { matching, type ChatCommand } from "@/engine/commandList";
import { triggerAt } from "@/engine/composerTrigger";
import { useMessages } from "@/i18n";
import { cn } from "@/lib/utils";
import { chatMessages } from "./messages";

/** The list's height at most, and the least it is worth: a low card gives it what stands over its field. */
const TALLEST_PX = 260;
const LOWEST_PX = 72;

type Read = { state: "none" | "loading" | "failed" } | { state: "ready"; commands: readonly ChatCommand[] };

interface CommandMenu {
  /** Drawn first inside the field's box: it opens upwards from there. */
  menu: ReactNode;
  /** Hears a key before the field does. True: it was the list's. */
  onKey: (event: KeyboardEvent) => boolean;
  /** For the field itself. */
  field: {
    "aria-autocomplete"?: "list";
    "aria-controls"?: string;
    "aria-activedescendant"?: string;
    onSelect: () => void;
    onFocus: () => void;
    onBlur: () => void;
  };
}

/**
 * The commands and skills offered over a chat's field once its message starts with `/`: a command runs only from there.
 * The keys are the command bar's (`@/agents/CommandInput`): arrows, Enter or Tab to pick, Escape closes the list alone.
 * A name typed whole is sent by Enter, as any message.
 */
export function useCommandMenu(fieldRef: RefObject<HTMLTextAreaElement | null>, draft: string, setDraft: (text: string) => void, load?: () => Promise<readonly ChatCommand[]>): CommandMenu {
  const t = useMessages(chatMessages).commands;
  const [caret, setCaret] = useState(0);
  const [focused, setFocused] = useState(false);
  const [closed, setClosed] = useState(false);
  const [active, setActive] = useState(0);
  const [read, setRead] = useState<Read>({ state: "none" });
  const listId = useId();

  const begins = load !== undefined && draft.startsWith("/");
  const trigger = begins ? triggerAt(draft, Math.min(caret, draft.length)) : null;
  const query = trigger?.kind === "command" && trigger.from === 0 ? trigger.query : null;
  const wanted = query !== null && focused && !closed;
  const shown = wanted && read.state === "ready" ? matching(query, read.commands) : [];
  const row = Math.min(active, Math.max(0, shown.length - 1));
  const open = wanted && (read.state !== "ready" || shown.length > 0);

  const look = () => {
    // Read only where it matters: a letter of any other message draws the field once.
    if (fieldRef.current?.value.startsWith("/")) setCaret(fieldRef.current.selectionStart);
  };
  useLayoutEffect(look, [draft, fieldRef]);
  useEffect(() => setActive(0), [query]);
  // Closed by Escape until the word is left.
  useEffect(() => {
    if (query === null) setClosed(false);
  }, [query]);

  // Read each time it opens (a skill may have been switched since), the last list shown meanwhile.
  useEffect(() => {
    if (!wanted || !load) return;
    let live = true;
    setRead((was) => (was.state === "ready" ? was : { state: "loading" }));
    load().then(
      (commands) => live && setRead({ state: "ready", commands }),
      (error: unknown) => {
        console.warn("the chat's commands not read", error);
        if (live) setRead((was) => (was.state === "ready" ? was : { state: "failed" }));
      },
    );
    return () => {
      live = false;
    };
  }, [wanted, load]);

  const pick = ({ name }: ChatCommand) => {
    const rest = draft.slice(trigger?.to ?? 0);
    const at = name.length + 2;
    setDraft(`/${name} ${rest.replace(/^ /, "")}`);
    setCaret(at);
    requestAnimationFrame(() => fieldRef.current?.setSelectionRange(at, at));
  };

  const onKey = (event: KeyboardEvent): boolean => {
    if (!open) return false;
    if (event.key === "Escape") {
      event.preventDefault();
      setClosed(true);
      return true;
    }
    if (shown.length === 0) return false;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      setActive((row + (event.key === "ArrowDown" ? 1 : shown.length - 1)) % shown.length);
      return true;
    }
    const plain = !event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey;
    const whole = shown[row].name.toLowerCase() === query?.toLowerCase();
    if (plain && (event.key === "Tab" || (event.key === "Enter" && !whole))) {
      event.preventDefault();
      pick(shown[row]);
      return true;
    }
    return false;
  };

  return {
    onKey,
    field: {
      ...(load ? { "aria-autocomplete": "list" as const } : {}),
      "aria-controls": open && shown.length > 0 ? listId : undefined,
      "aria-activedescendant": open && shown.length > 0 ? `${listId}-${row}` : undefined,
      onSelect: look,
      onFocus: () => {
        setFocused(true);
        look();
      },
      onBlur: () => setFocused(false),
    },
    menu: open && (
      <Menu>
        {shown.length > 0 ? (
          <Rows id={listId} label={t.label} skill={t.skill} commands={shown} row={row} point={setActive} pick={pick} />
        ) : (
          <p role="status" className="flex items-center gap-2 px-2 py-1.5 text-xs text-dp-text-2">
            {read.state === "failed" ? (
              t.failed
            ) : (
              <>
                <Loader2 aria-hidden className="size-3.5 shrink-0 dp-turning" />
                {t.loading}
              </>
            )}
          </p>
        )}
      </Menu>
    ),
  };
}

/** The box over the field, no taller than what the card has there. Solid: glass would show the conversation through its rows. Its wheel is its own: the canvas would pan or zoom. */
function Menu({ children }: { children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState(TALLEST_PX);
  useLayoutEffect(() => {
    const element = box.current;
    const card = element?.closest<HTMLElement>("[data-chat-body], [data-chat]");
    if (!element?.parentElement || !card) return;
    // Under the canvas's zoom a rectangle is not in the card's own pixels.
    const zoom = card.getBoundingClientRect().width / card.offsetWidth || 1;
    const room = (element.parentElement.getBoundingClientRect().top - card.getBoundingClientRect().top) / zoom - 12;
    setHeight(Math.max(LOWEST_PX, Math.min(TALLEST_PX, room)));
  }, []);
  useEffect(() => {
    const element = box.current;
    const own = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) event.stopPropagation();
    };
    element?.addEventListener("wheel", own);
    return () => element?.removeEventListener("wheel", own);
  }, []);
  return (
    <div className="relative">
      <div ref={box} data-chat-commands="" style={{ maxHeight: height }} className="absolute inset-x-0 bottom-0 z-10 mb-1.5 overflow-y-auto rounded-lg border border-dp-line-strong bg-(--dp-sticky-ground) p-1 shadow-lg">
        {children}
      </div>
    </div>
  );
}

function Rows({ id, label, skill, commands, row, point, pick }: { id: string; label: string; skill: string; commands: readonly ChatCommand[]; row: number; point: (row: number) => void; pick: (command: ChatCommand) => void }) {
  const list = useRef<HTMLUListElement>(null);
  // The highlighted row is kept in sight by its own box alone: `scrollIntoView` would move the canvas too.
  useLayoutEffect(() => {
    const box = list.current?.parentElement;
    const item = list.current?.children[row] as HTMLElement | undefined;
    if (!box || !item) return;
    if (item.offsetTop < box.scrollTop) box.scrollTop = row === 0 ? 0 : item.offsetTop;
    else if (item.offsetTop + item.offsetHeight > box.scrollTop + box.clientHeight) box.scrollTop = item.offsetTop + item.offsetHeight - box.clientHeight + 4;
  }, [row, commands]);
  return (
    <ul ref={list} id={id} role="listbox" aria-label={label}>
      {commands.map((command, i) => (
        <li
          key={command.name}
          id={`${id}-${i}`}
          role="option"
          aria-selected={i === row}
          onMouseDown={(event) => {
            // The field keeps the keyboard.
            event.preventDefault();
            pick(command);
          }}
          onMouseMove={() => i !== row && point(i)}
          className={cn("flex min-h-7 cursor-pointer items-baseline gap-2 rounded-md px-2 py-1 text-(length:--text-ui) leading-5", i === row ? "bg-dp-hover text-dp-text" : "text-dp-text-2")}
        >
          <span className="max-w-[60%] shrink-0 truncate font-mono text-dp-text">/{command.name}</span>
          <span className="min-w-0 flex-1 truncate text-xs">{command.description}</span>
          {command.skill && <span className="shrink-0 text-xs text-dp-text-3">{skill}</span>}
        </li>
      ))}
    </ul>
  );
}
