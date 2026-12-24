import { useEffect, useState } from "react";
import { repeatWhileSeen } from "./windowSeen";

/** The current time, refreshed every `everyMs` while the window is seen: what shows a clock re-renders on its own. */
export function useNow(everyMs: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => repeatWhileSeen(() => setNow(Date.now()), everyMs, { first: "later" }), [everyMs]);
  return now;
}
