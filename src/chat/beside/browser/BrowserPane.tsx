import { PaneHead } from "../ChatBeside";
import { ChatBrowser } from "./ChatBrowser";

/** The browser beside the chat. */
export default function BrowserPane({ nodeId }: { nodeId: string }) {
  return (
    <>
      <PaneHead id="browser" />
      <ChatBrowser nodeId={nodeId} place="pane" />
    </>
  );
}
