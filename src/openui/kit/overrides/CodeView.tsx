import { Copy } from "lucide-react";
import { Fragment, useEffect, useState } from "react";
import { toast } from "sonner";
import { usePalette } from "@/app/theme";
import { Button } from "@/components/ui/button";
import { useMessages } from "@/i18n";
import { cn } from "@/lib/utils";
import { Hint } from "@/shell/buttons";
import type { Token } from "../../highlight";
import { openuiMessages } from "../../messages";

/**
 * Code in a block of the output (cards B2 and B3 of the output-nodes plan): the
 * `CodeBlock` of the kit and the fences of its Markdown both draw it. It is the
 * app's own part, not the kit's react-syntax-highlighter, whose two fixed
 * themes (vscDarkPlus, oneLight) ignore the palette and read a comment at
 * 2.47:1 on calm: the Code Studio's parsers and its palette's colours
 * (`../../highlight.ts`, loaded on demand; plain text until then), on the
 * surface, even inside a Card, where they are measured. A copy button sits at
 * the top right.
 *
 * - `diff`: each line by its first character, `+` on the ok ink and `-` on the
 *   danger ink at the tint (Code Studio's inserted and deleted), `@@` quiet.
 * - `sh`, `shell`, `bash`, `console`: plain, with the `$` of a command in the
 *   quiet ink.
 * - Any language the Code Studio does not know is plain.
 */

const DIFF = new Set(["diff", "patch"]);
const SHELL = new Set(["sh", "shell", "bash", "zsh", "console", "terminal"]);

/** A diff's line kind, by its first characters: the file headers (`+++`, `---`) are not changes. */
export function diffKind(line: string): "add" | "del" | "hunk" | "plain" {
  if (/^(\+\+\+|---)(\s|$)/.test(line)) return "plain";
  if (line.startsWith("+")) return "add";
  if (line.startsWith("-")) return "del";
  if (line.startsWith("@@")) return "hunk";
  return "plain";
}

const DIFF_LOOK = { add: "bg-dp-ok/10 text-dp-ok", del: "bg-dp-danger/10 text-dp-danger", hunk: "text-dp-text-3", plain: "" } as const;

export function CodeView({ code, language }: { code: string; language: string }) {
  const t = useMessages(openuiMessages);
  const palette = usePalette();
  const name = language.trim().toLowerCase();
  const plain = DIFF.has(name) || SHELL.has(name);
  const [lines, setLines] = useState<Token[][] | null>(null);
  useEffect(() => {
    let live = true;
    setLines(null);
    if (name && !plain)
      void import("../../highlight")
        .then((m) => live && setLines(m.highlight(code, name, palette)))
        .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [code, name, plain, palette]);
  const copy = () => void navigator.clipboard.writeText(code).then(() => toast.success(t.copied), () => undefined);
  return (
    // The copy button has a gutter of its own beside the code, so a long line scrolls in its own room and never runs under it.
    <div className="group/code flex min-w-0 items-start rounded-md border border-dp-line bg-dp-surface" data-dp-code>
      <pre className="m-0 min-w-0 flex-1 overflow-x-auto py-2 pr-1 pl-2.5 font-mono text-xs leading-5 text-dp-text" data-lang={name || undefined}>
        <code>
          {DIFF.has(name)
            ? code.split("\n").map((line, i) => (
                <span key={i} data-diff={diffKind(line)} className={cn("-mx-2.5 block px-2.5", DIFF_LOOK[diffKind(line)])}>
                  {line || " "}
                </span>
              ))
            : SHELL.has(name)
              ? code.split("\n").map((line, i) => (
                  <Fragment key={i}>
                    {i > 0 && "\n"}
                    {line.startsWith("$ ") ? (
                      <>
                        <span data-prompt className="text-dp-text-3">
                          {"$ "}
                        </span>
                        {line.slice(2)}
                      </>
                    ) : (
                      line
                    )}
                  </Fragment>
                ))
              : lines
                ? lines.map((line, i) => (
                    <Fragment key={i}>
                      {i > 0 && "\n"}
                      {line.map((token, n) => (
                        <span key={n} style={token.style}>
                          {token.text}
                        </span>
                      ))}
                    </Fragment>
                  ))
                : code}
        </code>
      </pre>
      <Hint label={t.copyCode}>
        <Button type="button" variant="ghost" size="icon-xs" aria-label={t.copyCode} onClick={copy} className="m-1 shrink-0 text-dp-text-2">
          <Copy />
        </Button>
      </Hint>
    </div>
  );
}
