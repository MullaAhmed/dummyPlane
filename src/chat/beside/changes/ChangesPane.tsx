import { ChangesView } from "./ChangesView";
import { useChanges } from "./useChanges";

/** The changes beside a chat (`../panes.ts`): read from the engine, drawn by `ChangesView`. */
export default function ChangesPane({ nodeId }: { nodeId: string }) {
  const { shown, actions } = useChanges(nodeId);
  return <ChangesView shown={shown} actions={actions} />;
}
