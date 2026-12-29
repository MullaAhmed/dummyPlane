import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { ArrowDown, ArrowUp, Trash2 } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { FIELD_LABEL } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import { IconButton } from "@/shell/buttons";

/**
 * The fields of Library › Fleet types' editor, which saves each change as it is made: a text field commits when it is left
 * (Enter too, Escape puts the stored text back), never at each key, and says a refusal in place under it.
 */

/** What a commit answers: the words of a refusal to show under the field, or nothing when it saved. */
export type Committed = string | null | undefined | void;

export function CommitField(props: {
  /** The stored text: a change of it elsewhere (a rename, an undo) puts the field back on it. */
  value: string;
  onCommit: (next: string) => Promise<Committed> | Committed;
  /** Its accessible name, when no `<label>` names it. */
  label?: string;
  id?: string;
  describedBy?: string;
  placeholder?: string;
  /** A tall field for a sentence or two: Enter adds a line, only leaving it commits. */
  multiline?: boolean;
  /** Gives the field the keyboard, its text selected, once it is true (`onSettled` when it is left). */
  fresh?: boolean;
  onSettled?: () => void;
  numeric?: boolean;
  spellCheck?: boolean;
  /** The field's width, with its refusal under it: a refusal wraps in it, never widens the row. */
  className?: string;
  /** The input's own width inside it (a count is narrower than its refusal). */
  inputClassName?: string;
}) {
  const [error, setError] = useState<string | null>(null);
  const errorId = useId();
  const field = useRef<HTMLInputElement>(null);
  // Given once the type is the one just made, whenever that becomes known: the field may be drawn a moment before.
  useEffect(() => {
    if (!props.fresh) return;
    field.current?.focus();
    field.current?.select();
  }, [props.fresh]);
  const commit = async (element: HTMLInputElement | HTMLTextAreaElement) => {
    const next = props.multiline ? element.value : element.value.trim();
    if (next === props.value) {
      setError(null);
      return;
    }
    const refused = await props.onCommit(next);
    setError(typeof refused === "string" ? refused : null);
  };
  const common = {
    id: props.id,
    defaultValue: props.value,
    placeholder: props.placeholder,
    spellCheck: props.spellCheck ?? false,
    "aria-label": props.label,
    "aria-invalid": error !== null,
    "aria-describedby": [props.describedBy, error ? errorId : undefined].filter(Boolean).join(" ") || undefined,
  };
  return (
    <div className={cn("min-w-0", props.className)}>
      {props.multiline ? (
        <Textarea
          key={props.value}
          {...common}
          onBlur={(e) => void commit(e.currentTarget)}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.currentTarget.value = props.value;
              setError(null);
              e.currentTarget.blur();
            }
          }}
          className="min-h-16 text-(length:--text-ui) md:text-(length:--text-ui)"
        />
      ) : (
        <Input
          ref={field}
          key={props.value}
          {...common}
          inputMode={props.numeric ? "numeric" : undefined}
          onBlur={(e) => {
            // The keyboard was given once: a rename that remounts the field, or a return to the tab, leaves it where it is.
            if (props.fresh) props.onSettled?.();
            void commit(e.currentTarget);
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.currentTarget.value = props.value;
              setError(null);
            }
            if (e.key === "Enter" || e.key === "Escape") e.currentTarget.blur();
          }}
          className={cn("h-8", props.inputClassName)}
        />
      )}
      {error && (
        <p id={errorId} role="alert" className="mt-1 text-(length:--text-ui) leading-5 text-pretty text-dp-danger">
          {error}
        </p>
      )}
    </div>
  );
}

/** A field with its name over it, for the cards of the roster and the phases. */
export function Field({ label, hint, children, className, ...data }: { label: string; hint?: string; children: (ids: { id: string; describedBy: string | undefined }) => ReactNode; className?: string } & { [key: `data-${string}`]: string | undefined }) {
  const id = useId();
  const hintId = useId();
  return (
    <div {...data} className={cn("flex min-w-0 flex-col gap-1", className)}>
      <label htmlFor={id} className={FIELD_LABEL}>
        {label}
      </label>
      {children({ id, describedBy: hint ? hintId : undefined })}
      {hint && (
        <p id={hintId} className="text-(length:--text-ui) leading-5 text-pretty text-dp-text-2">
          {hint}
        </p>
      )}
    </div>
  );
}

/** One item of a list the editor orders (a role, a phase): its fields, and at its head the moves and the removal. */
export function ListCard({
  label,
  title,
  index,
  count,
  head,
  moveUp,
  moveDown,
  remove,
  onMove,
  onRemove,
  children,
  ...data
}: {
  /** The card's accessible name. */
  label: string;
  /** What the card is called, where it opens (a role by its name): its field is then below, the buttons beside the title. */
  title?: string;
  index: number;
  count: number;
  /** The item's name field, beside the buttons. */
  head: ReactNode;
  moveUp: string;
  moveDown: string;
  remove: string;
  onMove: (by: -1 | 1) => void;
  onRemove: () => void;
  children: ReactNode;
} & { [key: `data-${string}`]: string | undefined }) {
  const buttons = (
    <>
      <IconButton label={moveUp} onClick={() => onMove(-1)} disabled={index === 0}>
        <ArrowUp />
      </IconButton>
      <IconButton label={moveDown} onClick={() => onMove(1)} disabled={index === count - 1}>
        <ArrowDown />
      </IconButton>
      <IconButton label={remove} onClick={onRemove} className="hover:bg-dp-danger/10 hover:text-dp-danger focus-visible:ring-dp-danger">
        <Trash2 />
      </IconButton>
    </>
  );
  return (
    <section {...data} aria-label={label} className="flex flex-col gap-3 rounded-md border border-dp-line p-3">
      {title === undefined ? (
        <div className="flex items-start gap-1">
          <div className="min-w-0 flex-1">{head}</div>
          {buttons}
        </div>
      ) : (
        <>
          {/* Titled by its name, which is also a field below: a card of twelve says which one it is before its fields. */}
          <div className="flex items-center gap-1">
            <h4 data-card-title className="min-w-0 flex-1 truncate text-(length:--text-ui) font-medium text-dp-text">
              {title}
            </h4>
            {buttons}
          </div>
          {head}
        </>
      )}
      {children}
    </section>
  );
}
