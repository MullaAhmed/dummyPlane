import { Bot, FileText, Globe, LayoutDashboard, StickyNote } from "lucide-react";
import { useCanvas } from "@/canvas/canvasStore";
import { useMessages } from "@/i18n";
import { STATUS_TEXT } from "@/nodes/terminal/StatusPill";
import { StatusDot } from "@/nodes/terminal/StatusDot";
import { subagentAbout, subagentType } from "@/nodes/subagent/title";
import { entryOfElement, subagentNodesStore } from "@/nodes/subagent/store";
import { noteMessages } from "@/nodes/note/messages";
import { GeneratedText } from "@/openui/GeneratedText";
import { nodeNameOf, useNodes } from "@/store/nodes";
import { useStore } from "zustand";
import { FileText as FileBody } from "../FileView";
import { followerMessages } from "../messages";
import { useRoute } from "../route";
import { Card, Missing } from "./NodeCard";
import { Scroller } from "./Scroller";

const MARK = "size-4 shrink-0 text-dp-text-2";

/** What an agent showed (`show_output`), drawn as the window draws it. Its buttons send words to an agent: here they are off. */
export function OutputCard({ nodeId }: { nodeId: string }) {
  const record = useNodes((s) => s.nodes[nodeId]);
  const from = useNodes((s) => (record?.kind === "output" ? nodeNameOf(s.nodes[record.payload.source]) : ""));
  if (record?.kind !== "output") return <Missing text={followerMessages.canvas.missingNode} />;
  const { title, ui, zoom } = record.payload;
  return (
    <Card mark={<LayoutDashboard aria-hidden className={MARK} />} name={title || followerMessages.output} about={from}>
      <Scroller className="p-4">
        <div data-generated="" style={zoom && zoom !== 1 ? { zoom } : undefined}>
          <GeneratedText text={ui} title={title} />
        </div>
      </Scroller>
    </Card>
  );
}

export function NoteCard({ nodeId }: { nodeId: string }) {
  const t = useMessages(noteMessages);
  const text = useNodes((s) => {
    const record = s.nodes[nodeId];
    return record?.kind === "note" ? record.payload.text : null;
  });
  const hostId = useCanvas((s) => s.noteHosts[nodeId]);
  const host = useNodes((s) => (hostId ? nodeNameOf(s.nodes[hostId]) : ""));
  if (text === null) return <Missing text={followerMessages.canvas.missingNode} />;
  return (
    <Card mark={<StickyNote aria-hidden className="size-3.5 shrink-0 text-dp-text-2" />} name={host ? t.titleOf(host) : t.title}>
      <Scroller className="px-3 py-2 text-(length:--text-ui) leading-5 break-words whitespace-pre-wrap">{text}</Scroller>
    </Card>
  );
}

export function FileCard({ nodeId }: { nodeId: string }) {
  const projectId = useRoute((route) => route.projectId);
  const path = useNodes((s) => {
    const record = s.nodes[nodeId];
    return record?.kind === "file" ? record.payload.path : null;
  });
  if (!path || !projectId) return <Missing text={followerMessages.canvas.missingNode} />;
  return (
    <Card mark={<FileText aria-hidden className={MARK} />} name={path.split(/[\\/]/).pop() ?? path} about={path}>
      <Scroller>
        <FileBody projectId={projectId} path={path} />
      </Scroller>
    </Card>
  );
}

/** A sub-agent a session runs itself: what it was asked and what it said last. */
export function SubagentCard({ nodeId }: { nodeId: string }) {
  const t = followerMessages.sub;
  const entry = useStore(subagentNodesStore, (s) => entryOfElement(s.agents, nodeId));
  const done = entry?.state !== "running";
  return (
    <Card
      mark={<Bot aria-hidden className={MARK} />}
      name={entry ? subagentType(entry) : t.ended}
      about={entry ? subagentAbout(entry) : undefined}
      end={
        entry && (
          <span className={STATUS_TEXT}>
            <StatusDot state={done ? "done" : "working"} />
            {done ? t.done : t.working}
          </span>
        )
      }
    >
      <Scroller className="flex flex-col gap-1 px-3 py-2 font-mono text-xs leading-4.5">
        {!entry?.lines.length && <p className="text-dp-text-2">{entry ? t.waiting : t.ended}</p>}
        {entry?.lines.map((line, i) => (
          <p key={i} className={line.kind === "error" ? "break-words whitespace-pre-wrap text-dp-danger" : line.kind === "tool" || line.kind === "result" ? "break-words whitespace-pre-wrap text-dp-text-2" : "break-words whitespace-pre-wrap"}>
            {line.text}
          </p>
        ))}
      </Scroller>
    </Card>
  );
}

/** A page an agent has open in dummyPlane's own browser: it is on the PC's screen alone. */
export function BrowserCard({ nodeId }: { nodeId: string }) {
  const title = useNodes((s) => {
    const record = s.nodes[nodeId];
    return record?.kind === "browser" ? (record.payload.title ?? "") : "";
  });
  return (
    <Card mark={<Globe aria-hidden className={MARK} />} name={title || "Browser"}>
      <div className="grid min-h-0 flex-1 place-items-center p-6 text-center text-(length:--text-ui) leading-5 text-dp-text-2">{followerMessages.browserOnPc}</div>
    </Card>
  );
}
