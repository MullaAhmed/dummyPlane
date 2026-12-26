import { Button } from "@/components/ui/button";
import { followerMessages } from "./messages";

/** What a part of the page shows after an error in it: the rest goes on. */
export function Crash({ error, retry }: { error: Error; retry: () => void }) {
  const t = followerMessages;
  return (
    <div role="alert" className="m-auto flex max-w-xl flex-col items-start gap-2 rounded-lg border border-dp-line bg-dp-surface p-4 text-(length:--text-ui) text-dp-text">
      <p className="font-medium">{t.crash}</p>
      <p className="text-dp-text-2">{t.crashNext}</p>
      <Button variant="outline" size="sm" onClick={retry}>
        {t.crashRetry}
      </Button>
      <p className="line-clamp-3 font-mono text-xs text-dp-text-3">{error.message}</p>
    </div>
  );
}
