import { useState } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { ChevronRight, Maximize2, ShieldAlert } from "lucide-react";
import { withFixtures, type AgentSeed } from "@sb/fixtures";
import { AGENTS } from "@/agents/catalog";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useActivity } from "@/store/agentActivity";
import { terminalOf, useNodes } from "@/store/nodes";
import { useTerminalStatus } from "@/store/terminalStatus";
import { AgentFoot } from "./AgentFoot";
import { frameStyle, NODE_FRAME } from "./frame";
import { HeaderButton } from "./NodeHeader";
import { StatusPill } from "./StatusPill";
import { TerminalHeader } from "./TerminalHeader";

/*
 * A DRAFT, not the app's code: a delete outside an agent's folder is refused at once, and said on the agent's card, where
 * the person alone can allow that very command once. Two ways to show it: A, one at a time and in full; B, a list.
 */
interface Refused {
  command: string;
  /** Every folder or file it would delete; empty when the command does not say. */
  deletes: string[];
  why: string;
  ago: string;
}
const MINE = "D:/Projects/example-project";
const OLD: Refused = { command: 'rm -rf "D:/Projects/example-project-old"', deletes: ["D:/Projects/example-project-old"], why: `It is outside Quill's own folder, ${MINE}`, ago: "12 min ago" };
const SITE = "D:/Projects/example-site";
const LONG: Refused = {
  command: `cd ${MINE} && bun run build && rm -rf "${SITE}/dist" "${SITE}/coverage" "${SITE}/.cache" && mkdir -p "${SITE}/dist" && cp -r dist/. "${SITE}/dist/" && echo "new build in place, $(du -sh dist | cut -f1)"`,
  deletes: [`${SITE}/dist`, `${SITE}/coverage`, `${SITE}/.cache`],
  why: `They are outside Quill's own folder, ${MINE}`,
  ago: "3 min ago",
};
const UNKNOWN: Refused = { command: 'Remove-Item -Recurse -Force "$env:BUILD_CACHE\\*"', deletes: [], why: "The command names the folder by a variable, so dummyPlane cannot say what would go", ago: "6 min ago" };

/** Where it would delete: in a row, the first and how many more; opened, every one. */
const Where = ({ one, all = false }: { one: Refused; all?: boolean }) => {
  if (one.deletes.length === 0) return <span className="min-w-0 truncate text-(length:--text-ui) text-dp-text">A folder it cannot name</span>;
  if (!all) return <span className="min-w-0 truncate font-mono text-xs text-dp-text">{one.deletes.length > 1 ? `${one.deletes[0]} and ${one.deletes.length - 1} more` : one.deletes[0]}</span>;
  return (
    <ul className="font-mono text-xs leading-5 text-dp-text">
      {one.deletes.map((path) => (
        <li key={path} className="break-all">
          {path}
        </li>
      ))}
    </ul>
  );
};

/** Whole, however long it is: what is allowed is what was read. */
const Command = ({ text }: { text: string }) => (
  <code className="block rounded-md border border-dp-line bg-dp-field px-2.5 py-1.5 font-mono text-xs leading-5 break-words whitespace-pre-wrap text-dp-text select-text">{text}</code>
);

/** Allow takes a click, or Tab then Enter: it never has the focus by itself. Leave it refused comes first and puts the line away. */
const Answers = () => (
  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
    <Button type="button" size="sm">
      Leave it refused
    </Button>
    <Button type="button" size="sm" variant="outline">
      Allow this once
    </Button>
  </div>
);
const Terms = () => <p className="text-xs leading-4 text-dp-text-2">Allowing is for this one command, once, in the next 10 minutes. Quill is told it may try again.</p>;

/** A: the latest in full, the others counted, as a chat's requests are. */
function DraftA({ refused: [first, ...more] }: { refused: Refused[] }) {
  return (
    <div className="shrink-0 border-t border-dp-line bg-dp-terminal-head p-2">
      <div role="group" aria-label="Refused" className="flex flex-col gap-2 rounded-lg border border-dp-wait bg-dp-card p-3">
        <div className="flex min-w-0 items-center gap-2">
          <ShieldAlert aria-hidden className="size-4 shrink-0 text-dp-wait" />
          <p className="min-w-0 truncate text-(length:--text-ui) font-medium text-dp-text">Quill was stopped from deleting</p>
          <p className="ml-auto shrink-0 text-xs text-dp-text-2">{more.length > 0 ? `${first.ago} · ${more.length} more` : first.ago}</p>
        </div>
        <div className="flex flex-col gap-0.5 text-(length:--text-ui) leading-5">
          <Where one={first} all />
          <p className="text-dp-text-2">{first.why}</p>
        </div>
        <Command text={first.command} />
        <Answers />
        <Terms />
      </div>
    </div>
  );
}

/** B: every one on a line of its own, one open at a time. */
function DraftB({ refused }: { refused: Refused[] }) {
  const [open, setOpen] = useState(0);
  return (
    <div className="shrink-0 border-t border-dp-line bg-dp-terminal-head p-2">
      <div role="group" aria-label="Refused" className="flex flex-col rounded-lg border border-dp-wait bg-dp-card">
        <div className="flex min-w-0 items-center gap-2 px-3 py-2">
          <ShieldAlert aria-hidden className="size-4 shrink-0 text-dp-wait" />
          <p className="min-w-0 truncate text-(length:--text-ui) font-medium text-dp-text">{refused.length === 1 ? "1 delete was refused" : `${refused.length} deletes were refused`}</p>
        </div>
        <ul className="divide-y divide-dp-line border-t border-dp-line">
          {refused.map((one, i) => (
            <li key={one.command} className="flex flex-col">
              <button type="button" aria-expanded={open === i} onClick={() => setOpen(open === i ? -1 : i)} className="flex min-h-8 items-center gap-2 px-3 text-left">
                <ChevronRight aria-hidden className={cn("size-3.5 shrink-0 text-dp-text-2", open === i && "rotate-90")} />
                <Where one={one} />
                <span className="ml-auto shrink-0 text-xs text-dp-text-2">{one.ago}</span>
              </button>
              {open === i && (
                <div className="flex flex-col gap-2 px-3 pb-3 pl-8.5">
                  {one.deletes.length > 1 && <Where one={one} all />}
                  <p className="text-(length:--text-ui) leading-5 text-dp-text-2">{one.why}</p>
                  <Command text={one.command} />
                  <Answers />
                  <Terms />
                </div>
              )}
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

const SAID = `● I'll clear the old copy first, then move the new build in.

● Bash(rm -rf "D:/Projects/example-project-old")
  ⎿  Refused by dummyPlane: this deletes a folder outside the one
     this agent works in. The user can allow it once, in dummyPlane.

● The delete was refused, so I left the old copy where it is and
  went on with the build.`;

function Terminal({ nodeId, height, children }: { nodeId: string; height: number; children: React.ReactNode }) {
  const payload = useNodes((s) => terminalOf(s.nodes[nodeId]));
  const status = useTerminalStatus(nodeId);
  const activity = useActivity(nodeId);
  if (!payload) return null;
  return (
    <div className={cn(NODE_FRAME, "bg-dp-terminal")} style={{ ...frameStyle(false, false, false), width: 560, height }}>
      <TerminalHeader nodeId={nodeId} payload={payload} status={status} activity={activity} showStatus={false} onClose={() => undefined} />
      <div className="min-h-0 flex-1 overflow-hidden p-3">
        <pre className="font-mono text-[12px] leading-[18px] whitespace-pre-wrap text-[#e6ece6]">
          {SAID}
        </pre>
      </div>
      {children}
      <AgentFoot nodeId={nodeId} payload={payload} status={status} activity={activity} />
    </div>
  );
}

/** A small card: a mark with how many, and what was refused in the line; a press opens the card at full size. */
function Small({ nodeId, count, line }: { nodeId: string; count: number; line: string }) {
  const status = useTerminalStatus(nodeId);
  const activity = useActivity(nodeId);
  const { Icon } = AGENTS.claude;
  return (
    <div className="flex h-[72px] w-90 flex-col justify-center overflow-hidden rounded-xl border border-dp-line bg-dp-terminal-head px-3 dp-chrome-text">
      <div className="flex h-8 items-center gap-2">
        <Icon aria-hidden className="size-4 shrink-0" />
        <span className="min-w-0 truncate dp-chrome-name font-medium text-dp-text">Quill</span>
        <div className="ml-auto flex shrink-0 items-center gap-1">
          <Button type="button" size="xs" variant="ghost" className="gap-1 text-dp-wait hover:text-dp-wait">
            <ShieldAlert aria-hidden />
            {count} refused
          </Button>
          <StatusPill status={status} activity={activity} />
          <HeaderButton label="Expand" onClick={() => undefined}>
            <Maximize2 />
          </HeaderButton>
        </div>
      </div>
      <p className="truncate pl-6 leading-5 text-dp-text-2">{line}</p>
    </div>
  );
}

const agent = (id: string): AgentSeed => ({ id, name: "Quill", state: "working", minutes: 14, payload: { title: "Move the new build in", model: "claude-opus-5-5", cwd: MINE } });

const meta = {
  title: "Drafts/Allow this once",
  parameters: { layout: "fullscreen", ...withFixtures({ agents: [agent("ao-one"), agent("ao-many"), agent("ao-small")] }) },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

const sheet = (Draft: typeof DraftA): Story => ({
  render: () => (
    <div className="flex flex-wrap items-start gap-5 p-5">
      <Terminal nodeId="ao-one" height={500}>
        <Draft refused={[OLD]} />
      </Terminal>
      <Terminal nodeId="ao-many" height={660}>
        <Draft refused={[LONG, UNKNOWN, OLD]} />
      </Terminal>
      <Small nodeId="ao-small" count={3} line="Stopped from deleting D:/Projects/example-site/dist and 2 more" />
    </div>
  ),
});

export const OneAtATime: Story = sheet(DraftA);
export const AsAList: Story = sheet(DraftB);
