import type { Meta, StoryObj } from "@storybook/react-vite";
import { Ellipsis } from "lucide-react";
import type { AgentSeed } from "@sb/fixtures";
import { NodeBox, payloadOf } from "@sb/fixtures/nodes";
import { Button } from "@/components/ui/button";
import type { TerminalPayload } from "@/nodes/types";
import { terminalOf, useNodes } from "@/store/nodes";
import { InTerminalView } from "./InTerminalView";

const ASIDE: Partial<TerminalPayload> = {
  title: "Sign-in rework",
  sessionId: "s-quill",
  underChat: true,
  chatAside: { threadId: "thread-quill", model: "claude-sonnet-5-5", launched: true, sessionId: "s-quill", asideAt: "2026-12-22T14:00:00.000Z" },
};
const seed = (id: string, state: AgentSeed["state"], payload: Partial<TerminalPayload> = {}): AgentSeed => ({ id, name: "Quill", state, payload: { ...ASIDE, ...payload } });

/** The Chat view's panel of the agent, read from the store as the chat view does. */
function Live({ nodeId }: { nodeId: string }) {
  const payload = useNodes((s) => terminalOf(s.nodes[nodeId]));
  if (!payload) return null;
  return (
    <InTerminalView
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
  title: "Chat/In terminal view",
  component: InTerminalView,
  args: { nodeId: "itv-default", payload: payloadOf(seed("itv-default", "ready")), menu: null },
} satisfies Meta<typeof InTerminalView>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Its CLI idle: the banner, the way back to chat view, the way to its card. */
export const AtRest: Story = story(seed("itv-rest", "ready"));
/** Its CLI at work: the way back waits, and says why under the banner. */
export const CliAtWork: Story = story(seed("itv-busy", "working"));
/** With Remote Control: said before it goes back, since it ends there. */
export const WithRemoteControl: Story = story(seed("itv-remote", "ready", { remoteControl: true }));
/** The narrowest the chat view gets. */
export const Narrow: Story = story(seed("itv-narrow", "working"), { width: 320, height: 340 });
