import { PullsView } from "./PullsView";
import { usePulls } from "./usePulls";

/** The pull requests beside a chat (`../panes.ts`): read from the engine, drawn by `PullsView`. */
export default function PullsPane({ nodeId }: { nodeId: string }) {
  const { shown, actions } = usePulls(nodeId);
  return <PullsView shown={shown} actions={actions} />;
}
