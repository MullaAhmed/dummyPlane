/*
 * What the canvas nodes' stories stand on (src/nodes): the box a node fills, its record on the canvas, a terminal whose
 * process status holds while it is mounted, its saved screen, a Kanban board and a Fleet's mission.
 */
import type { ReactNode } from "react";
import { canvasStore } from "@/canvas/canvasStore";
import type { Mission } from "@/mission/mission";
import type { KanbanCard, KanbanPayload, TerminalPayload } from "@/nodes/types";
import { nodesStore, type NodeRecord } from "@/store/nodes";
import { terminalStatusStore, type TerminalStatus } from "@/store/terminalStatus";
import { terminalRecord, type AgentSeed, type GroupSeed } from "./agents";
import { EXAMPLE_FOLDER, WORKSPACE_ID } from "./names";
import type { Fixtures } from "./index";

/**
 * A box a canvas node fills: a node takes its element's size (NODE_SIZE of canvas/nodeElement.ts is the app's). The
 * node's id on a wrapper that draws no box, as nodes/NodeHost.tsx puts it: the glass of a node's pane is keyed on it
 * (index.css `[data-node-id] > …`).
 */
export function NodeBox({ width = 720, height = 440, children }: { width?: number; height?: number; children: ReactNode }) {
  return (
    <div className="relative" style={{ width, height }}>
      <div data-node-id="story-node" className="contents">
        {children}
      </div>
    </div>
  );
}

/** Puts node records on the canvas on screen, over what the fixtures laid in. */
export function seedRecords(records: Record<string, NodeRecord>) {
  nodesStore.setState((s) => ({ nodes: { ...s.nodes, ...records } }));
  canvasStore.setState((s) => ({ nodeIds: [...new Set([...s.nodeIds, ...Object.keys(records)])] }));
}

export const nodeRecord = <K extends NodeRecord["kind"]>(kind: K, payload: Extract<NodeRecord, { kind: K }>["payload"]) =>
  ({ workspaceId: WORKSPACE_ID, kind, payload }) as Extract<NodeRecord, { kind: K }>;

/** A terminal's payload of a seed: for the components that take `payload` as a prop. */
export const payloadOf = (seed: AgentSeed) => terminalRecord(seed).payload as TerminalPayload;

let release: (() => void) | null = null;

/**
 * Keeps the status the fixtures gave each terminal: a TerminalNode that mounts restores its saved screen and says
 * Stopped (no process of its own here). Give every state its own node id: xterm and this hold are per id.
 */
export function holdStatus(ids: readonly string[]) {
  release?.();
  const wanted: Record<string, TerminalStatus> = {};
  for (const id of ids) {
    const status = terminalStatusStore.getState().statuses[id];
    if (status) wanted[id] = status;
  }
  release = terminalStatusStore.subscribe(({ statuses }) => {
    const changed = Object.entries(wanted).filter(([id, status]) => statuses[id]?.state === "stopped" && status.state !== "stopped");
    if (changed.length > 0) terminalStatusStore.setState({ statuses: { ...statuses, ...Object.fromEntries(changed) } });
  });
}

/** What an example agent's terminal shows. */
export const SCREEN_TEXT = [
  "\x1b[2m>\x1b[0m Fix the sign-in redirect",
  "",
  "\x1b[32m●\x1b[0m Read(src/auth/redirect.ts)",
  "  \x1b[2m⎿  42 lines\x1b[0m",
  "",
  "\x1b[32m●\x1b[0m Edit(src/auth/redirect.ts)",
  "  \x1b[2m⎿  Updated with 3 additions and 1 removal\x1b[0m",
  "",
  "\x1b[32m●\x1b[0m The redirect now keeps the page you came from.",
  "",
].join("\r\n");

export const screenBytes = (text: string = SCREEN_TEXT) => Array.from(new TextEncoder().encode(text));

/**
 * A story of one terminal in this state: its seed, its groups, its saved screen, and its status held while it mounts.
 * `extra` adds to it (its own `ipc` answers, `apply`).
 */
export function terminalFixtures(seed: AgentSeed, extra: Fixtures & { groups?: GroupSeed[] } = {}): Fixtures {
  return {
    ...extra,
    agents: [seed],
    ipc: { get_scrollback: () => screenBytes(), ...extra.ipc },
    apply: async () => {
      holdStatus([seed.id]);
      await extra.apply?.();
    },
  };
}

// ── A Kanban board ──────────────────────────────────────────────────────────────────────────────────

export function card(id: string, title: string, patch: Partial<KanbanCard> = {}): KanbanCard {
  return { id, title, notes: "", priority: "none", ...patch };
}

/** A board of columns, each with its cards in order. */
export function boardOf(columns: { id: string; title: string; cards: KanbanCard[] }[], patch: Partial<KanbanPayload> = {}): KanbanPayload {
  return {
    columns: columns.map((c) => ({ id: c.id, title: c.title, cardIds: c.cards.map((one) => one.id) })),
    cards: Object.fromEntries(columns.flatMap((c) => c.cards.map((one) => [one.id, one]))),
    ...patch,
  };
}

const day = (offset: number) => {
  const date = new Date(Date.now() + offset * 86_400_000);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
};

/** The example board: every priority, a late and a near due date, a GitHub issue, agents. */
export function exampleBoard(patch: Partial<KanbanPayload> = {}): KanbanPayload {
  return boardOf(
    [
      {
        id: "todo",
        title: "To do",
        cards: [
          card("c-rate", "Rate limit the sign-in endpoint", { priority: "high", due: day(1), notes: "Five tries a minute, then a wait." }),
          card("c-copy", "Say why a password was refused", { priority: "low" }),
          card("c-docs", "Document the session cookie", { due: day(12) }),
        ],
      },
      {
        id: "doing",
        title: "In progress",
        cards: [
          card("c-redirect", "Keep the page after sign-in", { priority: "medium", agent: "Hulk", notes: "Deep links lose their query." }),
          card("c-mail", "Email sign-in endpoint", { agent: "Thor" }),
        ],
      },
      { id: "blocked", title: "Blocked", cards: [card("c-db", "Migrate the sessions table", { agent: "Nehemia", agentStatus: "blocked", priority: "high", due: day(-2) })] },
      {
        id: "done",
        title: "Done",
        cards: [card("c-tests", "End-to-end sign-out test", { agent: "Wanda", github: { repo: "example/example-project", number: 42, url: "https://github.com/example/example-project/issues/42", state: "closed" } })],
      },
    ],
    patch,
  );
}

// ── A Fleet's mission ───────────────────────────────────────────────────────────────────────────────

const task = (title: string, agent: string, budgetMin: number) => ({ title, agent, budgetMin, brief: `${title}: see the board's card, then report.` });

/** The members of the example mission, each with its own worktree. */
const member = (nodeId: string, name: string, title: string, report?: { status: "termine" | "bloque" | "echec"; summary: string }) => ({
  nodeId,
  name,
  task: title,
  budgetMin: 30,
  linked: false,
  branch: `dummyplane/${name.toLowerCase()}`,
  worktree: `${EXAMPLE_FOLDER}.worktrees/${name.toLowerCase()}`,
  sentAt: Date.now() - 12 * 60_000,
  ...(report ? { report: { ...report, at: Date.now() - 2 * 60_000 } } : {}),
});

export function exampleMission(state: "plan" | "en_cours" | "terminee", patch: Partial<Mission> = {}): Mission {
  const base = {
    name: "Sign-in rework",
    task: "Rework the sign-in flow: the endpoints, the page and an end-to-end test.",
    maxAgents: 3,
    plan: [task("Sign-in endpoints", "Thor", 30), task("Sign-in page", "Wanda", 30), task("End-to-end test", "Nehemia", 20)],
  };
  if (state === "plan") return { ...base, state, members: [], ...patch } as unknown as Mission;
  const members =
    state === "en_cours"
      ? [member("t-thor", "Thor", "Sign-in endpoints"), member("t-wanda", "Wanda", "Sign-in page", { status: "termine", summary: "Page done, 6 tests pass." })]
      : [
          member("t-thor", "Thor", "Sign-in endpoints", { status: "termine", summary: "Endpoints done." }),
          member("t-wanda", "Wanda", "Sign-in page", { status: "termine", summary: "Page done." }),
          member("t-nehemia", "Nehemia", "End-to-end test", { status: "termine", summary: "Sign in, sign out, sign in again: passes." }),
        ];
  return {
    ...base,
    state,
    slug: "sign-in-rework",
    branch: "dummyplane/sign-in-rework",
    startedAt: Date.now() - 18 * 60_000,
    ...(state === "terminee" ? { endedAt: Date.now() - 60_000, summary: "The sign-in flow is reworked: three tasks merged, all tests pass." } : {}),
    members,
    ...patch,
  } as unknown as Mission;
}
