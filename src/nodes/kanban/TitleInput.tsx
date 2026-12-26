import { useEffect, useRef, useState } from "react";
import { Input } from "@/components/ui/input";
import { useNativeKeyDown } from "@/lib/useNativeKeyDown";

/** A column title being edited: Enter or a click elsewhere keeps it, Escape cancels. */
export function TitleInput({ initial, onDone }: { initial: string; onDone: (title: string | null) => void }) {
  const [draft, setDraft] = useState(initial);
  const input = useRef<HTMLInputElement>(null);
  const cancelled = useRef(false);
  useNativeKeyDown(input, (e) => {
    if (e.key === "Enter") input.current?.blur();
    if (e.key === "Escape") {
      cancelled.current = true;
      onDone(null);
    }
  });
  useEffect(() => input.current?.select(), []);
  return (
    <Input
      ref={input}
      autoFocus
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => {
        if (!cancelled.current) onDone(draft);
      }}
      className="h-7 min-w-0 flex-1 border-transparent bg-dp-card px-1 text-(length:--text-ui) font-medium md:text-(length:--text-ui)"
    />
  );
}
