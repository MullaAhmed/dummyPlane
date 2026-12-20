import type { ReactNode } from "react";
import { Check } from "lucide-react";
import { SectionRow } from "@/components/SectionCard";
import { cn } from "@/lib/utils";

/**
 * One step of "Getting started" or "Set up": done, a tick and its words; to do, an empty box (its number where the
 * steps have an order), what it is for, and what to press.
 */
export function SetUpStep({ id, done, title, hint, doneWord, number, children }: { id: string; done: boolean; title: string; hint?: string; doneWord: string; number?: number; children?: ReactNode }) {
  return (
    <SectionRow data-step={id} data-done={String(done)} className="items-start py-2">
      {done ? (
        <span className="mt-0.5 grid size-4 shrink-0 place-items-center text-dp-ok">
          <Check className="size-4" aria-hidden />
          <span className="sr-only">{doneWord}</span>
        </span>
      ) : (
        <span aria-hidden={number === undefined} className="mt-0.5 grid size-4 shrink-0 place-items-center rounded-sm border border-dp-line-strong font-mono text-xs leading-none text-dp-text-2 tabular-nums">
          {number}
        </span>
      )}
      <span className="min-w-0 flex-1">
        <span className={cn("block leading-5", done ? "text-dp-text-2" : "font-medium text-dp-text")}>{title}</span>
        {!done && hint && <span className="block text-xs leading-4 text-dp-text-2">{hint}</span>}
      </span>
      {!done && children}
    </SectionRow>
  );
}
