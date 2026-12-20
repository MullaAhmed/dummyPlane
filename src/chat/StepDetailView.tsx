import { useContext, useState, type ReactNode } from "react";
import type { StepDetail } from "@/engine/toolResult";
import { Button } from "@/components/ui/button";
import { useMessages } from "@/i18n";
import { cn } from "@/lib/utils";
import { chatMessages } from "./messages";
import { ChatFolder, shortPath } from "./stepWords";

/** A result longer than this shows its start; the rest is one click away, so a long log never slows the conversation. */
export const SHOWN_LINES = 200;

const BOX = "max-h-72 overflow-auto font-mono text-xs leading-5 text-dp-text select-text";

/** Lines of text, the first `SHOWN_LINES` of them until the rest is asked for. `numberFrom`: the first one's number in its file. */
function Lines({ lines, numberFrom }: { lines: readonly string[]; numberFrom?: number }) {
  const t = useMessages(chatMessages).step;
  const [all, setAll] = useState(false);
  const shown = all ? lines : lines.slice(0, SHOWN_LINES);
  const rest = lines.length - shown.length;
  const width = numberFrom === undefined ? 0 : String(numberFrom + lines.length).length;
  return (
    <>
      <pre className="px-2.5 py-2 break-words whitespace-pre-wrap">
        {numberFrom === undefined
          ? shown.join("\n")
          : shown.map((line, i) => (
              <div key={i} className="flex gap-3">
                <span aria-hidden className="shrink-0 text-right text-dp-text-3 tabular-nums select-none" style={{ width: `${width}ch` }}>
                  {numberFrom + i}
                </span>
                <span className="min-w-0">{line || " "}</span>
              </div>
            ))}
      </pre>
      {rest > 0 && (
        <Button type="button" size="xs" variant="ghost" className="mb-1 ml-1.5 font-sans text-dp-text-2" onClick={() => setAll(true)}>
          {t.moreLines(rest)}
        </Button>
      )}
    </>
  );
}

const Quiet = ({ children }: { children: ReactNode }) => <p className="px-2.5 py-2 font-sans text-xs text-dp-text-2">{children}</p>;
const Head = ({ children, title }: { children: ReactNode; title?: string }) => (
  <p title={title} className="border-b border-dp-line px-2.5 py-1.5 break-all text-dp-text-2">
    {children}
  </p>
);

/** What a step holds, opened under its line: a command and what it printed, a file's lines, a search's matches, or text. */
export function StepDetailView({ detail, className }: { detail: StepDetail; className?: string }) {
  const t = useMessages(chatMessages).step;
  const folder = useContext(ChatFolder);
  return (
    <div data-step-detail={detail.kind} tabIndex={0} className={cn("rounded-md border border-dp-line bg-dp-field outline-none focus-visible:ring-2 focus-visible:ring-dp-accent/70", BOX, className)}>
      {detail.kind === "command" && (
        <>
          <Head>
            <span className="whitespace-pre-wrap text-dp-text">{detail.command}</span>
          </Head>
          {detail.output ? <Lines lines={detail.output.replace(/\n$/, "").split("\n")} /> : <Quiet>{t.noOutput}</Quiet>}
        </>
      )}
      {detail.kind === "file" && (
        <>
          <Head title={detail.path}>{shortPath(detail.path, folder)}</Head>
          {detail.lines.length > 0 ? <Lines lines={detail.lines} numberFrom={detail.startLine ?? 1} /> : <Quiet>{t.emptyFile}</Quiet>}
        </>
      )}
      {detail.kind === "matches" &&
        (detail.files.length === 0 ? (
          <Quiet>{t.noMatches}</Quiet>
        ) : (
          <ul className="py-1.5">
            {detail.files.map((file) => (
              <li key={file.path} className="px-2.5 py-0.5">
                <p title={file.path} className="break-all">
                  {shortPath(file.path, folder)}
                </p>
                {file.matches.map((match, i) => (
                  <p key={i} className="flex gap-3 text-dp-text-2">
                    <span className="w-[4ch] shrink-0 text-right text-dp-text-3 tabular-nums">{match.line}</span>
                    <span className="min-w-0 break-words whitespace-pre-wrap">{match.text.trim()}</span>
                  </p>
                ))}
              </li>
            ))}
          </ul>
        ))}
      {detail.kind === "text" && <Lines lines={detail.text.replace(/\n$/, "").split("\n")} />}
    </div>
  );
}
