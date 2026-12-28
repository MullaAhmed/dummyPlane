import { useEffect, useRef, useState } from "react";
import { Check, Copy } from "lucide-react";
import { writeClipboard } from "@/app/selectCopySetting";
import { useMessages } from "@/i18n";
import { toastError } from "@/lib/errorToast";
import { cn } from "@/lib/utils";
import { HintedButton } from "@/shell/buttons";
import { openuiMessages } from "./messages";

/** How long the button says that it copied. */
const SAID_MS = 1_600;

/** Copies `text` as it was written, its Markdown included: what is pasted elsewhere keeps its lists and its code. */
export function CopyButton({ text, label, className }: { text: string; label: string; className?: string }) {
  const t = useMessages(openuiMessages);
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const copy = () =>
    void writeClipboard(text).then(
      () => {
        setCopied(true);
        clearTimeout(timer.current);
        timer.current = setTimeout(() => setCopied(false), SAID_MS);
      },
      (error: unknown) => toastError(t.copyFailed, { error }),
    );
  return (
    <HintedButton data-copy="" size="icon-xs" variant="ghost" aria-label={copied ? t.copied : label} hint={copied ? t.copied : label} hintSide="top" className={cn("bg-(--dp-sticky-ground) text-dp-text-2 hover:text-dp-text", className)} onClick={copy}>
      {copied ? <Check /> : <Copy />}
    </HintedButton>
  );
}
