import type { ReactNode } from "react";
import { Loader2 } from "lucide-react";

/** What stands in the conversation's place, in its middle. */
export const Middle = ({ children }: { children: ReactNode }) => <div className="flex min-h-0 flex-1 flex-col items-center justify-center p-6">{children}</div>;

/** Something on its way, with no share of it to tell. */
export const Busy = ({ text }: { text: string }) => (
  <Middle>
    <p role="status" className="flex items-center gap-2 text-(length:--text-ui) text-dp-text-2">
      <Loader2 aria-hidden className="size-3.5 motion-safe:animate-spin" />
      {text}
    </p>
  </Middle>
);
