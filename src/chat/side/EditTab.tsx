import { TerminalEdit } from "@/canvas/TerminalEdit";

/**
 * The agent's Edit panel, the canvas's own (`@/canvas/TerminalEdit`), beside its conversation: a chat's model, effort,
 * permissions, preset and extras; a terminal's launch settings while the agent runs in one. One per agent (its key, in
 * `./ChatSide.tsx`): a name typed for one is never saved on the next. In a pane widened for a board its rows keep a
 * form's width.
 */
export function EditTab({ nodeId }: { nodeId: string }) {
  return (
    <div data-chat-edit={nodeId} className="flex min-h-0 w-full max-w-md flex-1 flex-col p-4">
      <TerminalEdit nodeId={nodeId} />
    </div>
  );
}
