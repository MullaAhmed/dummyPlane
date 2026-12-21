import { useState, type ReactNode } from "react";

/** The picture folders main.ts serves at /redesign/<folder> (STORYBOOK_REDESIGN_DIR); empty when none. */
const SETS = new Set(((import.meta.env.STORYBOOK_REDESIGN_SETS as string | undefined) ?? "").split(",").filter(Boolean));

/**
 * Before and now: the picture taken before the redesign, left, beside the real component, right. `before` is a picture's
 * name in `before/<palette>/` of the redesign folder, without its extension; the PNGs are never in the repo. Without that
 * folder, or a file it lacks, the left side says so and the story still renders. `width`: how wide the picture is drawn
 * (one taken at twice the pixels). `height` is the room of the live side: a panel placed `absolute` needs one.
 */
export function Compare({ before, palette, width, height, children }: { before: string; palette: unknown; width?: number; height?: number; children: ReactNode }) {
  const src = `./redesign/before/${palette === "calm" ? "calm" : "expressive"}/${before}.png`;
  const [missing, setMissing] = useState<string | null>(null);
  return (
    <div className="flex flex-wrap items-start gap-6">
      <figure className="m-0 flex flex-col gap-2">
        <figcaption className="text-xs font-medium text-dp-text-2">Before</figcaption>
        {SETS.has("before") && missing !== src ? (
          <img src={src} alt={`Before: ${before}`} style={{ width }} onError={() => setMissing(src)} className="block h-auto max-w-full rounded-lg" />
        ) : (
          <p className="m-0 max-w-80 rounded-lg border border-dashed border-dp-line p-4 text-xs text-dp-text-2">
            {SETS.has("before") ? `No picture of ${before} in the redesign folder.` : "No pictures here: set STORYBOOK_REDESIGN_DIR to the folder that holds before/, then start Storybook again."}
          </p>
        )}
      </figure>
      <figure className="m-0 flex flex-col gap-2">
        <figcaption className="text-xs font-medium text-dp-text-2">Now</figcaption>
        <div className="relative" style={{ height }}>
          {children}
        </div>
      </figure>
    </div>
  );
}
