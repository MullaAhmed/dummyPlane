import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { Copy, Locate, Maximize2, SquareDashed } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useMessages } from "@/i18n";
import { toastError } from "@/lib/errorToast";
import { outputMessages } from "@/nodes/output/messages";
import { useVerdict } from "@/nodes/output/useVerdict";
import { VerdictMark } from "@/nodes/output/VerdictMark";
import type { OutputActions } from "@/openui/actions";
import { GeneratedText } from "@/openui/GeneratedText";
import { Hint } from "@/shell/buttons";
import type { OutputDoors, OutputView } from "./shown";

/** An output taller than this (px) is cut, with a button that shows it whole: a conversation is read on, and none scrolls inside it. */
export const FOLD = 560;
/** Cut only when there is this much more to see: never a button that shows two lines. */
const FOLD_SLACK = 120;

/**
 * An output in the conversation of the Chat view, where its agent showed it (`t3/outputs.ts` places it): the head of its node in
 * one line (its verdict's mark, its title, when it changed) and what the node draws, by the same parts, the full width of the
 * messages. It is the node's own output, so a change of it changes this block; it can be read large in its tab, or on the canvas.
 */
export function OutputBlock({ view, doors }: { view: OutputView; doors: OutputDoors }) {
  const t = useMessages(outputMessages);
  const { id, state } = view;
  const shown = state && !("gone" in state) ? state : null;
  const title = shown?.title || view.title || t.untitled;
  const { verdict, onParseResult } = useVerdict(shown?.ui ?? "");
  const hears = shown?.hears === true;
  const { send } = doors;
  const actions = useMemo<OutputActions>(
    () => ({
      scope: id,
      ...(send && hears
        ? {
            // The app says whether it went: the button reads Sent once it did, here as on the canvas.
            send: (message: string, label: string) => {
              send(message, label);
              return false;
            },
          }
        : {}),
      ...(view.asShown ? { noSend: t.onThePc } : {}),
    }),
    [id, send, hears, view.asShown, t],
  );
  const inner = useRef<HTMLDivElement>(null);
  const [tall, setTall] = useState(false);
  const [whole, setWhole] = useState(false);
  useLayoutEffect(() => {
    const element = inner.current;
    if (!element) return;
    // Out of the page (scrolled away) it measures nothing: what was found stands.
    const read = () => element.offsetHeight > 0 && setTall(element.offsetHeight > FOLD + FOLD_SLACK);
    read();
    const observer = new ResizeObserver(read);
    observer.observe(element);
    return () => observer.disconnect();
  }, [shown !== null]);

  if (state && "gone" in state)
    return (
      <p data-output-block={id} data-gone="" className="flex min-w-0 items-center gap-2 px-1 text-xs text-dp-text-2">
        <SquareDashed aria-hidden className="size-3.5 shrink-0" />
        <span className="min-w-0 truncate">{title}</span>
        <span className="shrink-0">· {t.offCanvas}</span>
      </p>
    );

  const copy = () => {
    if (!shown) return;
    void import("@/openui/plainTextKit")
      .then((m) => navigator.clipboard.writeText(m.programAsText(shown.ui)))
      .then(
        () => toast.success(t.copied),
        (error: unknown) => toastError(t.copyFailed, { error }),
      );
  };
  const about = [shown?.from, view.asShown ? t.asShown : shown?.updated].filter(Boolean).join(" · ");
  const cut = tall && !whole;
  return (
    <section data-output-block={id} aria-label={title} className="min-w-0 overflow-hidden rounded-lg border border-dp-line bg-dp-surface text-sm text-dp-text">
      <header className="flex h-10 min-w-0 items-center gap-2 border-b border-dp-line pr-1.5 pl-3">
        <VerdictMark tone={verdict?.tone ?? null} />
        <h3 className="min-w-0 truncate text-(length:--text-ui) font-medium" title={title}>
          {title}
        </h3>
        <span className="min-w-0 shrink-[9999] truncate text-xs text-dp-text-2">{about}</span>
        <div className="ml-auto flex shrink-0 items-center gap-0.5 text-dp-text-2">
          {shown && <HeadButton label={t.copy} onClick={copy} icon={<Copy />} />}
          {shown && doors.showOnCanvas && <HeadButton label={t.showOnCanvas} onClick={doors.showOnCanvas} icon={<Locate />} />}
          {shown && doors.openTab && <HeadButton label={t.enlarge} onClick={doors.openTab} icon={<Maximize2 />} />}
        </div>
      </header>
      <div className="relative">
        <div data-output-cut={cut ? "" : undefined} className="overflow-hidden" style={cut ? { maxHeight: FOLD, maskImage: "linear-gradient(to bottom, #000 calc(100% - 64px), transparent)" } : undefined}>
          <div ref={inner} data-output-body="" className="p-4 select-text max-sm:p-3">
            {shown && <GeneratedText text={shown.ui} actions={actions} title={shown.title} onParseResult={onParseResult} />}
          </div>
        </div>
        {tall && (
          <div className="flex justify-center border-t border-dp-line p-1">
            <Button type="button" variant="ghost" size="sm" aria-expanded={whole} onClick={() => setWhole(!whole)}>
              {whole ? t.showLess : t.showAll}
            </Button>
          </div>
        )}
      </div>
    </section>
  );
}

function HeadButton({ label, icon, onClick }: { label: string; icon: React.ReactNode; onClick: () => void }) {
  return (
    <Hint label={label}>
      <Button type="button" variant="ghost" size="icon-sm" aria-label={label} onClick={onClick}>
        {icon}
      </Button>
    </Hint>
  );
}
