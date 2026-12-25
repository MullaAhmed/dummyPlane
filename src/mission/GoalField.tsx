import { useEffect, useRef, useState } from "react";
import { Textarea } from "@/components/ui/textarea";
import { canvasStore } from "@/canvas/canvasStore";
import { useMessages } from "@/i18n";
import { useNativeKeyDown } from "@/lib/useNativeKeyDown";
import { AccentButton } from "@/shell/buttons";
import type { KeepFocus } from "./focusHome";
import { goalFocusTaken, goalFocusWanted, sendGoal } from "./goalStore";
import { missionMessages } from "./messages";

/** A field the person may be typing in: the field never takes the keyboard from one, except this Fleet's own terminal's. */
const TYPING = "input, textarea, select, [contenteditable='true']";
/** Longer than a dialog takes to leave. */
const AFTER_DIALOG_MS = 300;

/**
 * Where a Fleet with no goal takes it: a text area at the head of the panel, Enter sends it (Shift+Enter adds a line),
 * Start beside it. It gives the goal as typing it in the Fleet's terminal does (`sendGoal`), whatever CLI runs there, and
 * the terminal keeps working. It takes the keyboard when it opens on the Fleet the person is at (the active or the selected
 * node), unless they are typing in another field: a reload with several Fleets takes it from nobody.
 * `keepFocus` brings the keyboard back to the panel once the field is gone.
 */
export function GoalField({ nodeId, keepFocus }: { nodeId: string; keepFocus: KeepFocus }) {
  const t = useMessages(missionMessages).goal;
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null);
  const block = useRef<HTMLDivElement>(null);
  const canSend = text.trim() !== "" && !sending;

  useEffect(() => {
    const { activeNode, view } = canvasStore.getState();
    const made = goalFocusWanted(nodeId);
    if (!made && activeNode !== nodeId && !view.selectedIds.includes(nodeId)) return;
    const take = () => {
      const active = document.activeElement;
      const own = field.current?.closest("[data-node-id]");
      const elsewhere = active instanceof HTMLElement && active !== document.body && !own?.contains(active) && active.matches(TYPING);
      if (!elsewhere) field.current?.focus({ preventScroll: true });
    };
    take();
    if (!made) return;
    // A dialog still leaving gives the keyboard back to what opened it: take it once more after that.
    // Not cleared on unmount: the want is spent either way, and a field gone takes nothing.
    setTimeout(() => {
      goalFocusTaken();
      take();
    }, AFTER_DIALOG_MS);
  }, []);

  const send = () => {
    if (!canSend) return;
    setSending(true);
    keepFocus(async () => {
      const sent = await sendGoal(nodeId, text);
      // The field stays, with its text, when the goal did not go: a toast said why.
      if (!sent) {
        setSending(false);
        field.current?.focus({ preventScroll: true });
      }
    });
  };

  // Inside a Fleet's node the canvas must not see its keys; Enter sends, unless it picks an IME's candidate.
  useNativeKeyDown(field, (event) => {
    if (event.isComposing || event.keyCode === 229) return;
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      send();
    }
  });
  // Tab can bring the keyboard to Start: a Backspace there must not delete the node.
  useNativeKeyDown(block, () => undefined);

  return (
    <div ref={block} data-goal-field className="flex flex-col gap-2">
      <Textarea
        ref={field}
        value={text}
        readOnly={sending}
        rows={2}
        aria-label={t.label}
        placeholder={t.placeholder}
        onChange={(event) => setText(event.target.value)}
        className="max-h-40 min-h-16 resize-none"
      />
      <div className="flex items-center gap-2">
        <span className="min-w-0 truncate text-dp-text-3">{t.keys}</span>
        <AccentButton size="sm" className="ml-auto" disabled={!canSend} onClick={send}>
          {t.start}
        </AccentButton>
      </div>
    </div>
  );
}
