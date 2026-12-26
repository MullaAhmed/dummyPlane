import { agentChanged, type UndoOutcome } from "@/agents/agentChanges";
import { messages } from "@/i18n";
import { cutWhole } from "@/lib/cut";
import { refused, said, type ToolResult } from "@/mcp/agentTools";
import { fitted } from "@/mcp/compact";
import { memoryToolMessages } from "@/mcp/memoryMessages";
import { isRefusal, reachOf } from "@/mcp/reach";
import { linkedTeamAgents } from "@/mission/store";
import { notesAgentList, notesAgentRead } from "@/notes/ipc";
import { nodeNameOf, nodesStore } from "@/store/nodes";
import { errorText } from "@/studio/parts";
import { aboutOf, dayOf, factNamed, flat, nameFrom, sameText } from "./facts";
import { globalInstructions, MAX_FACT_CHARS, MAX_FACTS, memoryAgent, memoryRemoveFact, memoryWriteFact, type AgentMemory, type Fact, type FactFields } from "./ipc";
import { memoryChanged } from "./memoryStore";

/**
 * The agents' side of the project's memory (docs/design/memory-panel.md). `memory` reads it, for every role: the
 * user's instructions, what agents learned, the notes' names. `remember` and `forget` write what agents learned, one
 * fact a file, for an agent and a Fleet (not a Manager, as for the notes' write tools). No tool writes the
 * instructions: those are the user's alone.
 */

/** Protects the agent's context: one scope's instructions, or a note read by name, is cut past this, and says so. */
const MAX_INSTRUCTIONS_CHARS = 6_000;
const MAX_NOTE_CHARS = 100_000;
/** The notes' names in the list: enough to find one, the notes tool lists them all. */
const MAX_NOTE_NAMES = 60;
/** A fact in a change's line, in the toast and the notifications. */
const TOLD_CHARS = 120;

const t = () => messages(memoryToolMessages).tool;

/** Additive and read-only: offered to every session, next to `notes`. */
export function memoryToolSpec() {
  return {
    name: "memory",
    description: t().description,
    inputSchema: { type: "object", properties: { about: { type: "string", description: t().about }, name: { type: "string", description: t().name } } },
  };
}

const who = (fact: Fact) => [fact.by, dayOf(fact.at)].filter(Boolean).join(", ");

/** A fact in the list: its name to read or replace it, its subject, its text on one line. */
const line = (fact: Fact) => `- ${fact.name} [${aboutOf(fact.about)}]: ${flat(fact.text)}${who(fact) ? ` (${who(fact)})` : ""}`;

const shown = (text: string) => (text.length > MAX_INSTRUCTIONS_CHARS ? `${cutWhole(text, MAX_INSTRUCTIONS_CHARS)}\n${t().instructionsCut(MAX_INSTRUCTIONS_CHARS)}` : text);

/** The instructions' part: every project's first, as a session reads them at launch. */
function instructionsOf(global: string, project: string): string[] {
  const [all, own] = [global.trim(), project.trim()];
  if (!all && !own) return [t().noInstructions];
  return [t().instructions, ...(all ? [t().forAll, shown(all)] : []), ...(own ? [t().forProject, shown(own)] : [])];
}

/** The facts' part, with as many as the answer holds: the newest first, the rest counted. */
function learnedOf(memory: AgentMemory, facts: readonly Fact[], header: string, before: readonly string[], after: readonly string[]): string {
  return fitted(facts.length, (count) => {
    const left = facts.length - count;
    return [...before, header, ...facts.slice(0, count).map(line), ...(left > 0 ? [t().moreFacts(left)] : []), ...(memory.skipped > 0 ? [t().skipped(memory.skipped)] : []), ...after].join("\n");
  });
}

async function list(nodeId: string, fleet: boolean): Promise<ToolResult> {
  const callers = fleet ? [nodeId, ...linkedTeamAgents(nodeId).map((agent) => agent.nodeId)] : [nodeId];
  const [memory, global, notes] = await Promise.all([memoryAgent(nodeId), globalInstructions(), notesAgentList(callers)]);
  const names = notes.map((note) => note.name);
  const noteLines =
    names.length === 0
      ? []
      : ["", t().notes(names.length), `${names.slice(0, MAX_NOTE_NAMES).join(", ")}${names.length > MAX_NOTE_NAMES ? ` ${t().moreNotes(names.length - MAX_NOTE_NAMES)}` : ""}`];
  const before = [...instructionsOf(global, memory.instructions), ""];
  if (memory.facts.length === 0) return said([...before, t().noFacts, ...(memory.skipped > 0 ? [t().skipped(memory.skipped)] : []), ...noteLines].join("\n"));
  return said(learnedOf(memory, memory.facts, t().learned(memory.facts.length), before, noteLines));
}

async function listAbout(nodeId: string, raw: string): Promise<ToolResult> {
  const memory = await memoryAgent(nodeId);
  const about = aboutOf(raw);
  const facts = memory.facts.filter((fact) => aboutOf(fact.about) === about);
  if (facts.length === 0) return said(t().noFactsAbout(about, [...new Set(memory.facts.map((fact) => aboutOf(fact.about)))]));
  return said(learnedOf(memory, facts, t().learnedAbout(facts.length, about), [], []));
}

const whole = (head: string, text: string) => said(`${head}\n${text.length > MAX_NOTE_CHARS ? `${cutWhole(text, MAX_NOTE_CHARS)}\n${t().cut(MAX_NOTE_CHARS)}` : text}`);

/** One fact, else the note of that name: the list shows both. */
async function read(nodeId: string, name: string): Promise<ToolResult> {
  const fact = factNamed((await memoryAgent(nodeId)).facts, name);
  if (fact) return whole(t().fact(fact.name, aboutOf(fact.about), who(fact)), fact.text);
  let note: string;
  try {
    note = await notesAgentRead(nodeId, name.trim());
  } catch {
    return refused(t().notFound(name));
  }
  return whole(t().note(name.trim()), note);
}

/** The tool `memory`: the whole memory without argument, the facts of a subject with `about`, one fact or note with `name`. */
export async function memoryTool(nodeId: string, fleet: boolean, args: Record<string, unknown>): Promise<ToolResult> {
  const { about, name } = args;
  if (about !== undefined && about !== null && typeof about !== "string") return refused(t().aboutNotText);
  if (name !== undefined && name !== null && typeof name !== "string") return refused(t().nameNotText);
  if (about?.trim() && name?.trim()) return refused(t().oneOf);
  try {
    if (name?.trim()) return await read(nodeId, name);
    return about?.trim() ? await listAbout(nodeId, about) : await list(nodeId, fleet);
  } catch (error) {
    return refused(errorText(error));
  }
}

/** The tools that write what agents learned; never the instructions, which no tool writes. */
export const MEMORY_WRITE_TOOLS: ReadonlySet<string> = new Set(["remember", "forget"]);

const w = () => messages(memoryToolMessages).write;

/** Their specs, after the notes' write tools'. */
export function memoryWriteTools() {
  const m = w();
  return [
    {
      name: "remember",
      description: m.rememberDescription,
      inputSchema: {
        type: "object",
        properties: { text: { type: "string", description: m.text }, about: { type: "string", description: m.about }, name: { type: "string", description: m.name } },
        required: ["text", "about"],
      },
    },
    { name: "forget", description: m.forgetDescription, inputSchema: { type: "object", properties: { name: { type: "string", description: m.forgetName } }, required: ["name"] } },
  ];
}

const actorOf = (callerId: string) => nodeNameOf(nodesStore.getState().nodes[callerId]) || w().someone;

const fieldsOf = (fact: Fact): FactFields => ({ by: fact.by, at: fact.at, about: fact.about, text: fact.text });

/** An Undo never throws: what the disk refused is why it did not happen. */
async function undone(projectId: string, work: () => Promise<UndoOutcome>): Promise<UndoOutcome> {
  try {
    const outcome = await work();
    if (outcome.done) memoryChanged(projectId);
    return outcome;
  } catch (error) {
    return { done: false, why: errorText(error) };
  }
}

/** The Undo of a save: a new fact is deleted, a replaced one gets its old text back, while the disk still holds what the agent wrote. */
export function undoSaved(projectId: string, name: string, written: string, before: Fact | undefined): Promise<UndoOutcome> {
  const u = w().undo;
  return undone(projectId, async () => {
    if (!before) {
      const removed = await memoryRemoveFact(projectId, name, written);
      if (removed.status === "removed") return { done: true };
      return { done: false, why: removed.disk === null ? u.gone : u.changedSince };
    }
    const saved = await memoryWriteFact(projectId, name, fieldsOf(before), written);
    if (saved.status === "saved") return { done: true };
    return { done: false, why: saved.disk === null ? u.gone : u.changedSince };
  });
}

/** The Undo of a delete: the fact is written back as it was, if no fact of that name exists since. */
export function undoForgotten(projectId: string, fact: Fact): Promise<UndoOutcome> {
  return undone(projectId, async () => {
    const saved = await memoryWriteFact(projectId, fact.name, fieldsOf(fact), null);
    return saved.status === "saved" ? { done: true } : { done: false, why: w().undo.backSince };
  });
}

const told = (text: string) => {
  const one = flat(text);
  return one.length > TOLD_CHARS ? `${cutWhole(one, TOLD_CHARS)}…` : one;
};

/** remember: a new fact under a name made from its text, or the new text of the fact `name`; never the same fact twice. */
async function remember(callerId: string, args: Record<string, unknown>): Promise<ToolResult> {
  const m = w();
  if (typeof args.text !== "string") return refused(args.text === undefined || args.text === null ? m.textMissing : m.textNotText);
  const text = args.text.trim();
  if (!text) return refused(m.textMissing);
  const length = [...text].length;
  if (length > MAX_FACT_CHARS) return refused(m.tooLong(length, MAX_FACT_CHARS));
  if (args.about !== undefined && args.about !== null && typeof args.about !== "string") return refused(m.aboutNotText);
  if (args.name !== undefined && args.name !== null && typeof args.name !== "string") return refused(m.nameNotText);
  const asked = (args.name ?? "").trim();
  const reach = reachOf(callerId);
  if (isRefusal(reach)) return reach;
  const actor = actorOf(callerId);
  try {
    // A second try for a new fact only: another agent may have taken its name between the list and the write.
    for (let attempt = 0; ; attempt++) {
      const memory = await memoryAgent(callerId);
      const target = asked ? factNamed(memory.facts, asked) : undefined;
      if (asked && !target) return refused(m.notFound(asked));
      const about = target && !args.about?.trim() ? target.about : aboutOf(args.about ?? "");
      const twin = memory.facts.find((fact) => sameText(fact.text, text) && (fact !== target || aboutOf(fact.about) === aboutOf(about)));
      if (twin) return refused(m.same(twin.name));
      if (!target && memory.facts.length >= MAX_FACTS) return refused(m.full(MAX_FACTS));
      const name = target?.name ?? nameFrom(text, memory.facts.map((fact) => fact.name));
      const written = await memoryWriteFact(memory.projectId, name, { by: actor, at: new Date().toISOString(), about, text }, target?.version ?? null);
      if (written.status === "conflict") {
        if (!target && attempt === 0) continue;
        return refused(m.changedMeanwhile(name, "saved"));
      }
      const { projectId } = memory;
      const { version } = written;
      memoryChanged(projectId);
      agentChanged({
        agentId: callerId,
        workspaceId: reach.workspaceId,
        text: target ? m.change.replaced(actor, name) : m.change.remembered(actor, told(text)),
        undo: () => undoSaved(projectId, name, version, target),
      });
      return said(target ? m.replaced(name) : m.saved(name, aboutOf(about)));
    }
  } catch (error) {
    return refused(errorText(error));
  }
}

/** forget: the fact leaves the disk, kept whole for the Undo of this session. */
async function forget(callerId: string, args: Record<string, unknown>): Promise<ToolResult> {
  const m = w();
  if (args.name !== undefined && args.name !== null && typeof args.name !== "string") return refused(m.nameNotText);
  const asked = (args.name ?? "").trim();
  if (!asked) return refused(m.nameMissing);
  const reach = reachOf(callerId);
  if (isRefusal(reach)) return reach;
  try {
    const memory = await memoryAgent(callerId);
    const fact = factNamed(memory.facts, asked);
    if (!fact) return refused(m.notFound(asked));
    const removed = await memoryRemoveFact(memory.projectId, fact.name, fact.version);
    if (removed.status === "conflict") return refused(removed.disk === null ? m.notFound(fact.name) : m.changedMeanwhile(fact.name, "deleted"));
    const { projectId } = memory;
    memoryChanged(projectId);
    agentChanged({
      agentId: callerId,
      workspaceId: reach.workspaceId,
      text: m.change.forgotten(actorOf(callerId), fact.name),
      undo: () => undoForgotten(projectId, fact),
    });
    return said(m.forgotten(fact.name));
  } catch (error) {
    return refused(errorText(error));
  }
}

/** One call of the memory's write tools, by name; null when `name` is none of them. */
export function memoryWriteTool(callerId: string, name: string, args: Record<string, unknown>): Promise<ToolResult> | null {
  switch (name) {
    case "remember":
      return remember(callerId, args);
    case "forget":
      return forget(callerId, args);
    default:
      return null;
  }
}
