import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { Loader2 } from "lucide-react";
import { matching, type ChatCommand } from "@/engine/commandList";
import { triggerAt, type Trigger } from "@/engine/composerTrigger";
import { fileLink, nameOfPath, type ProjectFile } from "@/engine/projectFiles";
import { useMessages } from "@/i18n";
import { cn } from "@/lib/utils";
import { useChatSetting } from "@/settings/chatSettings";
import { chatMessages } from "./messages";

/** The list's height at most, and the least it is worth: a low card gives it what stands over its field. */
const TALLEST_PX = 260;
const LOWEST_PX = 72;

/** What the engine is asked for the list. Rejects when it cannot be. */
export interface MenuSources {
  /** The chat's commands and skills. */
  commands?: () => Promise<readonly ChatCommand[]>;
  /** The files of its folder that fit what is typed. */
  files?: (query: string) => Promise<readonly ProjectFile[]>;
}

type Read<T> = { state: "none" | "loading" | "failed" } | { state: "ready"; found: readonly T[]; query?: string };

/** One line of the list: what it is, what is said of it, and what picking it writes. */
interface Row {
  key: string;
  name: string;
  detail?: string;
  tag?: string;
  writes: string;
}

/** Typed on, the files are searched after this pause (the Chat view's own). */
const PAUSE_MS = 120;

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
 * What is offered over a chat's field for the word at the cursor, as in the Chat view: the commands and skills once a
 * message starts with `/` (a command runs only from there), the skills after a `$` and the files after an `@`, anywhere.
 * The keys are the command bar's (`@/agents/CommandInput`): arrows, Enter or Tab to pick, Escape closes the list alone.
 * A command or a skill typed whole is sent by Enter, as any message.
 */
export function useCommandMenu(fieldRef: RefObject<HTMLTextAreaElement | null>, draft: string, setDraft: (text: string) => void, { commands: load, files: find }: MenuSources): CommandMenu {
  const t = useMessages(chatMessages).commands;
  const skillsToo = useChatSetting("showSkillsInSlashMenu");
  const [trigger, setTrigger] = useState<Trigger | null>(null);
  const [focused, setFocused] = useState(false);
  const [closed, setClosed] = useState(false);
  const [active, setActive] = useState(0);
  const [commands, setCommands] = useState<Read<ChatCommand>>({ state: "none" });
  const [files, setFiles] = useState<Read<ProjectFile>>({ state: "none" });
  const listId = useId();

  const kind = trigger?.kind;
  const query = trigger?.query ?? "";
  const wanted = trigger !== null && focused && !closed;
  const read = kind === "file" ? files : commands;
  const shown = useMemo((): Row[] => {
    if (kind === "file") return files.state === "ready" ? files.found.map(({ path, folder }) => ({ key: path, name: nameOfPath(path), detail: path.slice(0, Math.max(0, path.lastIndexOf("/"))), ...(folder ? { tag: t.folder } : {}), writes: fileLink(path) })) : [];
    if (!kind || commands.state !== "ready") return [];
    const sign = kind === "skill" ? "$" : "/";
    // After a "$", the skills; after a "/", the commands, and the skills unless Settings > Chat leaves them out.
    return matching(query, kind === "skill" ? commands.found.filter((one) => one.skill) : skillsToo ? commands.found : commands.found.filter((one) => !one.skill)).map(({ name, description, skill }) => ({ key: name, name: sign + name, detail: description, ...(skill && kind === "command" ? { tag: t.skill } : {}), writes: sign + name }));
  }, [kind, query, commands, files, t, skillsToo]);
  const row = Math.min(active, Math.max(0, shown.length - 1));
  const open = wanted && (read.state !== "ready" || shown.length > 0);

  const look = () => {
    const field = fieldRef.current;
    const found = field && triggerAt(field.value, field.selectionStart);
    const offered = found && (found.kind === "file" ? find : load && (found.kind === "skill" || found.from === 0)) ? found : null;
    // The same word: a letter of any other message draws the field once.
    setTrigger((was) => (was && offered && was.kind === offered.kind && was.query === offered.query && was.from === offered.from ? was : offered));
  };
  const offers = `${load !== undefined} ${find !== undefined}`;
  useLayoutEffect(look, [draft, fieldRef, offers]);
  useEffect(() => setActive(0), [kind, query]);
  // Closed by Escape until the word is left.
  const at = trigger?.from;
  useEffect(() => setClosed(false), [kind, at]);

  // Read each time it opens (a skill may have been switched since), the last list shown meanwhile.
  const lists = wanted && kind !== "file";
  useEffect(() => {
    if (!lists || !load) return;
    let live = true;
    setCommands((was) => (was.state === "ready" ? was : { state: "loading" }));
    load().then(
      (found) => live && setCommands({ state: "ready", found }),
      (error: unknown) => {
        console.warn("the chat's commands not read", error);
        if (live) setCommands((was) => (was.state === "ready" ? was : { state: "failed" }));
      },
    );
    return () => {
      live = false;
    };
  }, [lists, load]);

  // The files found for the letters before stay until those for these come.
  const searches = wanted && kind === "file";
  useEffect(() => {
    if (!searches || !find) return setFiles((was) => (was.state === "none" ? was : { state: "none" }));
    let live = true;
    setFiles((was) => (was.state === "ready" ? was : { state: "loading" }));
    const timer = setTimeout(() => {
      find(query).then(
        (found) => live && setFiles({ state: "ready", found, query }),
        (error: unknown) => {
          console.warn("the chat's files not searched", error);
          if (live) setFiles({ state: "failed" });
        },
      );
    }, PAUSE_MS);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [searches, query, find]);
  const stale = kind === "file" && files.state === "ready" && files.query !== query;

  const pick = ({ writes }: Row) => {
    // What is listed was found for other letters: the right ones are on their way.
    if (!trigger || stale) return;
    const at = trigger.from + writes.length + 1;
    setDraft(`${draft.slice(0, trigger.from)}${writes} ${draft.slice(trigger.to).replace(/^ /, "")}`);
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
    const whole = kind !== "file" && shown[row].name.slice(1).toLowerCase() === query.toLowerCase();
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
      ...(load || find ? { "aria-autocomplete": "list" as const } : {}),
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
          <Rows id={listId} label={kind === "file" ? t.files : kind === "skill" ? t.skills : t.label} rows={shown} row={row} point={setActive} pick={pick} />
        ) : (
          <p role="status" className="flex items-center gap-2 px-2 py-1.5 text-xs text-dp-text-2">
            {read.state === "failed" ? (
              kind === "file" ? t.filesFailed : t.failed
            ) : (
              <>
                <Loader2 aria-hidden className="size-3.5 shrink-0 dp-turning" />
                {kind === "file" ? t.searching : t.loading}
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
      <div ref={box} data-chat-commands="" style={{ maxHeight: height }} className="absolute inset-x-0 bottom-0 z-10 mb-1.5 overflow-y-auto dp-float rounded-lg border bg-(--dp-sticky-ground) p-1 shadow-dp">
        {children}
      </div>
    </div>
  );
}

function Rows({ id, label, rows, row, point, pick }: { id: string; label: string; rows: readonly Row[]; row: number; point: (row: number) => void; pick: (row: Row) => void }) {
  const list = useRef<HTMLUListElement>(null);
  // The highlighted row is kept in sight by its own box alone: `scrollIntoView` would move the canvas too.
  useLayoutEffect(() => {
    const box = list.current?.parentElement;
    const item = list.current?.children[row] as HTMLElement | undefined;
    if (!box || !item) return;
    if (item.offsetTop < box.scrollTop) box.scrollTop = row === 0 ? 0 : item.offsetTop;
    else if (item.offsetTop + item.offsetHeight > box.scrollTop + box.clientHeight) box.scrollTop = item.offsetTop + item.offsetHeight - box.clientHeight + 4;
  }, [row, rows]);
  return (
    <ul ref={list} id={id} role="listbox" aria-label={label}>
      {rows.map((one, i) => (
        <li
          key={one.key}
          id={`${id}-${i}`}
          role="option"
          aria-selected={i === row}
          onMouseDown={(event) => {
            // The field keeps the keyboard.
            event.preventDefault();
            pick(one);
          }}
          onMouseMove={() => i !== row && point(i)}
          className={cn("flex min-h-7 cursor-pointer items-baseline gap-2 rounded-md px-2 py-1 text-(length:--text-ui) leading-5", i === row ? "bg-dp-hover text-dp-text" : "text-dp-text-2")}
        >
          <span className="max-w-[60%] shrink-0 truncate font-mono text-dp-text">{one.name}</span>
          <span className="min-w-0 flex-1 truncate text-xs">{one.detail}</span>
          {one.tag && <span className="shrink-0 text-xs text-dp-text-3">{one.tag}</span>}
        </li>
      ))}
    </ul>
  );
}
