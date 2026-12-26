import { useMemo } from "react";
import { InlineProblem } from "@/components/InlineProblem";
import { studioRead } from "@/ipc/studio";
import { isMarkdown, renderMarkdown } from "@/studio/markdown";
import { followerMessages } from "./messages";
import { useRead } from "./useRead";

const MAX_LINES = 4000;
/** How often a file on screen is looked at again. */
const EVERY_MS = 15_000;

/** A file of the project, to read: Markdown as a page, anything else as numbered lines. */
export function FileText({ projectId, path }: { projectId: string; path: string }) {
  const t = followerMessages;
  const file = useRead(`${projectId}:${path}`, () => studioRead(projectId, path), EVERY_MS);
  const lines = useMemo(() => (file.state === "ready" ? file.value.text.split("\n") : []), [file]);
  if (file.state === "loading") return <p className="p-4 text-(length:--text-ui) text-dp-text-2">{t.loading}</p>;
  if (file.state === "error") return <InlineProblem place="list" title={t.code.fileFailed} error={file.error} action={{ label: t.states.retry, onClick: file.again }} />;
  if (isMarkdown(path)) return <div className="mx-auto max-w-3xl p-4">{renderMarkdown(file.value.text)}</div>;
  const shown = lines.slice(0, MAX_LINES);
  return (
    <div className="w-max min-w-full py-2 font-mono text-xs leading-5">
      {lines.length > MAX_LINES && <p className="px-4 pb-2 font-sans text-dp-text-2">{t.code.long(MAX_LINES)}</p>}
      <div className="flex">
        <pre aria-hidden className="sticky left-0 shrink-0 bg-dp-surface pr-3 pl-4 text-right text-dp-text-3 select-none">{shown.map((_, i) => i + 1).join("\n")}</pre>
        <pre className="pr-4 text-dp-text">{shown.join("\n")}</pre>
      </div>
    </div>
  );
}
