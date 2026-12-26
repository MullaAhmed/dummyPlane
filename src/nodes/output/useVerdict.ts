import { useCallback, useState } from "react";
import type { ParseResult } from "@openuidev/react-lang";
import { sameVerdict, verdictOf, type Verdict } from "@/openui/verdict";

/**
 * What the first Callout of program `ui` says, read when the kit has parsed it (it loads on demand, so the header is as it was until
 * then, and for Markdown, which has no verdict). Kept with the text it was read from: an output updated in place shows no
 * verdict of the last one while the new is read. `parsed`: the kit has read this very text.
 */
export function useVerdict(ui: string) {
  const [read, setRead] = useState<{ ui: string; verdict: Verdict | null } | null>(null);
  const onParseResult = useCallback(
    (result: ParseResult | null) => {
      const verdict = verdictOf(result);
      setRead((was) => (was && was.ui === ui && sameVerdict(was.verdict, verdict) ? was : { ui, verdict }));
    },
    [ui],
  );
  const parsed = read?.ui === ui;
  return { verdict: parsed ? read.verdict : null, parsed, onParseResult };
}
