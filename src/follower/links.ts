import { openUrl } from "@/host";
import { setThreadOpener } from "@/links/route";
import { engineId } from "./engineId";
import { go } from "./route";

/** A thread's link pressed in a card, a file or a note: one of this PC's engine shows in the chats, any other in a tab of its own. */
export function installFollowerLinks(): () => void {
  setThreadOpener(({ environmentId, threadId }, url) => {
    void engineId().then(
      (own) => (own.toLowerCase() === environmentId ? go({ page: "chats", threadId }) : void openUrl(url)),
      () => void openUrl(url),
    );
  });
  return () => setThreadOpener(null);
}
