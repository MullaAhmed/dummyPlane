import type { Meta, StoryObj } from "@storybook/react-vite";
import { Ellipsis } from "lucide-react";
import type { AgentSeed } from "@sb/fixtures";
import { NodeBox, payloadOf } from "@sb/fixtures/nodes";
import { Button } from "@/components/ui/button";
import type { TerminalPayload } from "@/nodes/types";
import { terminalOf, useNodes } from "@/store/nodes";
import { TerminalAgentView } from "./TerminalAgentView";

const seed = (id: string, name: string, state: AgentSeed["state"], payload: Partial<TerminalPayload> = {}): AgentSeed => ({ id, name, state, payload: { title: name, ...payload } });

/** The Chat view's panel of the agent, read from the store as the chat view does. */
function Live({ nodeId }: { nodeId: string }) {
  const payload = useNodes((s) => terminalOf(s.nodes[nodeId]));
  if (!payload) return null;
  return (
    <TerminalAgentView
      nodeId={nodeId}
      payload={payload}
      menu={
        <Button type="button" size="icon-xs" variant="ghost" aria-label="More actions">
          <Ellipsis />
        </Button>
      }
    />
  );
}

function story(s: AgentSeed, { width = 560, height = 340 } = {}) {
  return {
    render: () => (
      <NodeBox width={width} height={height}>
        <Live nodeId={s.id} />
      </NodeBox>
    ),
    parameters: { fixtures: { agents: [s] }, docs: { story: { height: `${height + 40}px` } } },
  } satisfies StoryObj;
}

const meta = {
  title: "Chat/Terminal agent",
  component: TerminalAgentView,
  args: { nodeId: "ta-default", payload: payloadOf(seed("ta-default", "Quill", "ready", { sessionId: "s-quill" })), menu: null },
} satisfies Meta<typeof TerminalAgentView>;

export default meta;
type Story = StoryObj<typeof meta>;

/** An old Claude terminal at rest, with its conversation: it opens as a chat, or the person goes to its card. */
export const ClaudeAtRest: Story = story(seed("ta-rest", "Quill", "ready", { sessionId: "s-quill" }));
/** The same at work: Open as a chat waits, and says why. */
export const ClaudeGreyedWithReason: Story = story(seed("ta-busy", "Quill", "working", { sessionId: "s-quill" }));
/** Another CLI's agent: no conversation to carry over, so only the way to its card. */
export const Codex: Story = story({ ...seed("ta-codex", "Atlas", "ready"), agent: "codex" });
/** The narrowest the chat view gets. */
export const Narrow: Story = story(seed("ta-narrow", "Quill", "working", { sessionId: "s-quill" }), { width: 320 });
