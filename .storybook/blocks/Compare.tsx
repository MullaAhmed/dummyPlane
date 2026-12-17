import { useState, type ReactNode } from "react";

/** The mock-up folders main.ts serves at /redesign/<folder> (STORYBOOK_REDESIGN_DIR); empty when none. */
const SETS = new Set(((import.meta.env.STORYBOOK_REDESIGN_SETS as string | undefined) ?? "").split(",").filter(Boolean));

/** Whether a mock-up folder is served here: a story can leave its Compare out when it is not. */
export function hasMockups(set: string): boolean {
  return SETS.has(set);
}

/**
 * Today vs redesign: the real component, left, beside a mock-up image, right. `mockup` is a path inside the redesign
 * folder, `<folder>/<file>.png` (e.g. "after/02-agents-panel-crop.png"); the PNGs are never in the repo. Without that
 * folder (no STORYBOOK_REDESIGN_DIR), or a file it lacks, the right side says so and the story still renders.
 * `height` is the room of the left side: a panel placed `absolute` needs one.
 */
export function Compare({ mockup, height, children, today = "Today", redesign = "Redesign" }: { mockup: string; height?: number; children: ReactNode; today?: string; redesign?: string }) {
  const [missing, setMissing] = useState(false);
  const set = mockup.split("/")[0];
  const served = SETS.has(set) && !missing;
  return (
    <div className="flex flex-wrap items-start gap-6">
      <figure className="m-0 flex flex-col gap-2">
        <figcaption className="text-xs font-medium text-dp-text-2">{today}</figcaption>
        <div className="relative" style={{ height }}>
          {children}
        </div>
      </figure>
      <figure className="m-0 flex flex-col gap-2">
        <figcaption className="text-xs font-medium text-dp-text-2">
          {redesign} <span className="font-mono text-dp-text-3">{mockup}</span>
        </figcaption>
        {served ? (
          <img src={`./redesign/${mockup}`} alt={`${redesign}: ${mockup}`} onError={() => setMissing(true)} className="block h-auto max-w-full rounded-lg" />
        ) : (
          <p className="m-0 max-w-80 rounded-lg border border-dashed border-dp-line p-4 text-xs text-dp-text-2">
            {SETS.has(set) ? `No ${mockup} in the redesign folder.` : `No mock-ups here: set STORYBOOK_REDESIGN_DIR to the folder that holds ${set}/, then start Storybook again.`}
          </p>
        )}
      </figure>
    </div>
  );
}
