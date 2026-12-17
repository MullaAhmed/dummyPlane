import { useState } from "react";
import { Hint } from "@/shell/buttons";

/**
 * A toast's thing on one line (docs/design-system.md, Alerts): cut where the toast ends, never wrapped, with the whole in a
 * hint to the left of the toasts, so it covers none of them. The words are all in the line for a screen reader; the hint
 * opens only on a line that is cut.
 */
export function CutLine({ children }: { children: string }) {
  const [cut, setCut] = useState(false);
  return (
    <Hint label={children} side="left" expanded={!cut}>
      <span className="block truncate" onPointerEnter={(event) => setCut(event.currentTarget.scrollWidth > event.currentTarget.clientWidth)}>
        {children}
      </span>
    </Hint>
  );
}
