import { SquareArrowOutUpRight } from "lucide-react";
import { useMessages } from "@/i18n";
import { putBrowserOnCanvas } from "@/nodes/browser/put";
import { IconButton } from "@/shell/buttons";
import { PaneHead } from "../ChatBeside";
import { ChatBrowser } from "./ChatBrowser";
import { browserMessages } from "./messages";

/** The browser beside the chat. */
export default function BrowserPane({ nodeId }: { nodeId: string }) {
  const t = useMessages(browserMessages);
  return (
    <>
      <PaneHead id="browser">
        <IconButton label={t.putOnCanvas} onClick={() => void putBrowserOnCanvas(nodeId)}>
          <SquareArrowOutUpRight />
        </IconButton>
      </PaneHead>
      <ChatBrowser nodeId={nodeId} place="pane" />
    </>
  );
}
