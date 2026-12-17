import { useMemo } from "react";
import { cn } from "@/lib/utils";
import { factHead, factSpans } from "./facts";

/** A fact's words as a row sets them: code, paths and constants in the mono face, the rest as written. */
export function Spans({ text }: { text: string }) {
  return factSpans(text).map((span, index) =>
    span.kind === "code" ? (
      <code key={index} className="font-mono text-xs wrap-anywhere">
        {span.text}
      </code>
    ) : (
      span.text
    ),
  );
}

/**
 * A fact's text, led by its own first words (`factHead`) in the text's ink and medium weight, the rest in the quieter
 * ink; a fact new since the last look is heavier and wholly in the text's ink, as an unread notification is. The
 * caller's paragraph clamps or wraps it.
 */
export function FactText({ text, fresh = false }: { text: string; fresh?: boolean }) {
  const head = useMemo(() => factHead(text), [text]);
  return (
    <>
      {head && (
        <span data-head className={cn("text-dp-text", fresh ? "font-semibold" : "font-medium")}>
          <Spans text={head.head} />
        </span>
      )}
      <span className={fresh ? "text-dp-text" : "text-dp-text-2"}>
        <Spans text={head ? head.rest : text.trim()} />
      </span>
    </>
  );
}
