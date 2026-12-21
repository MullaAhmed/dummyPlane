import { useEffect, useMemo, useState, type ReactNode } from "react";
import { TriangleAlert } from "lucide-react";
import { InlineProblem } from "@/components/InlineProblem";
import { approvalText } from "@/engine/approvalText";
import { useMessages } from "@/i18n";
import { DiffRow, MAX_LINES } from "@/review/DiffRow";
import { lineDiff } from "@/studio/lineDiff";
import { setupTexts } from "../ipc";
import { setupMessages } from "../setupMessages";
import type { SetupText } from "../types";

/* The texts an approval is for, as they were approved and as they are, and what is said over them. */

export function Warned({ children }: { children: ReactNode }) {
  return (
    <p className="flex items-start gap-1.5 text-xs leading-4 text-dp-text">
      <TriangleAlert aria-hidden className="mt-px size-3.5 shrink-0 text-dp-wait" />
      <span className="min-w-0 break-words">{children}</span>
    </p>
  );
}

/** What is on screen is no longer what was there when the person began to read. */
export function ChangedNotice() {
  const t = useMessages(setupMessages);
  return (
    <p role="alert" data-changed-under="" className="flex items-start gap-1.5 text-(length:--text-ui) leading-5 text-dp-text">
      <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-dp-wait" />
      {t.changed}
    </p>
  );
}

/**
 * Whether something came in since this was first shown. The files are read again when the window comes back: a press on
 * Approve would else be for a version that took the place of the one that was read.
 */
export function useSeen(versions: readonly string[]): boolean {
  const [seen] = useState(() => new Set(versions));
  return versions.some((version) => !seen.has(version));
}

/**
 * The texts of one thing, read again when its fingerprint changes; `problem` in their place when they cannot be read.
 * None are asked for of a thing that cannot be compared (no fingerprint): it says why itself.
 */
export function useTexts(projectId: string, folder: string | undefined, id: string, fingerprint: string | null): { texts: SetupText[] | null; problem: ReactNode } {
  const t = useMessages(setupMessages);
  const [again, setAgain] = useState(0);
  const key = JSON.stringify([projectId, folder, id, fingerprint, again]);
  const [read, setRead] = useState<{ key: string; texts?: SetupText[]; error?: unknown } | null>(null);
  useEffect(() => {
    if (fingerprint === null) return;
    let alive = true;
    setupTexts(projectId, folder, id).then(
      (texts) => alive && setRead({ key, texts }),
      (error: unknown) => alive && setRead({ key, error }),
    );
    return () => {
      alive = false;
    };
  }, [projectId, folder, id, fingerprint, key]);
  // An answer for another version is none.
  const held = read?.key === key ? read : null;
  return {
    texts: held?.texts ?? null,
    problem: held && !held.texts ? <InlineProblem place="row" title={t.notRead} error={held.error} action={{ label: t.retry, onClick: () => setAgain((n) => n + 1) }} /> : null,
  };
}

export function TextList({ texts }: { texts: readonly SetupText[] }) {
  const t = useMessages(setupMessages);
  // It changed on disk since it was listed: an Approve of it would be refused too.
  if (texts.length === 0) return <p className="text-xs text-dp-text-2">{t.noText}</p>;
  return (
    <ul className="flex min-w-0 flex-col gap-3">
      {texts.map((text) => (
        <li key={text.path} data-text={text.path} className="min-w-0">
          <p className="mb-1 font-mono text-xs break-all text-dp-text-2">{text.path}</p>
          <TextChange text={text} />
        </li>
      ))}
    </ul>
  );
}

function TextChange({ text: { path, before, now } }: { text: SetupText }) {
  const t = useMessages(setupMessages);
  const change = useMemo(() => {
    if (now === null) return null;
    // What a screen would not draw is named where it stands: a yes is for what was read.
    const after = approvalText(now);
    const whole = (text: string) => text.replace(/\n$/, "").split("\n").map((line, i) => ({ kind: "add" as const, text: line, new: i + 1 }));
    return { lines: before === null ? whole(after.text) : lineDiff(approvalText(before).text, after.text, t.unchanged), hidden: after.hidden, cut: after.cut };
  }, [before, now, t]);
  if (change === null) return <Warned>{t.notShown}</Warned>;
  return (
    <div className="flex flex-col gap-1.5">
      <div tabIndex={0} role="group" aria-label={path} className="max-h-72 overflow-auto rounded-md border border-dp-line font-mono text-xs leading-normal outline-none focus-visible:ring-2 focus-visible:ring-dp-accent/70">
        {change.lines.slice(0, MAX_LINES).map((line, i) => (
          <DiffRow key={i} line={line} />
        ))}
      </div>
      {change.hidden.length > 0 && <Warned>{t.hidden(change.hidden)}</Warned>}
      {(change.cut || change.lines.length > MAX_LINES) && <Warned>{t.changesCut}</Warned>}
    </div>
  );
}
