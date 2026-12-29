/**
 * A thread of the person's own upstream app on this PC (not dummyPlane's engine): shown read-only, with "Continue in
 * dummyPlane", which carries its conversation over by the path "Continue as chat" uses. That install is never changed:
 * dummyPlane reads it through a read-only session the person made themselves (`src-tauri/src/t3_home.rs`); until they
 * have, the link says how, and the conversation can be picked by hand (`./homeThreadDialog.tsx`).
 */
import { connectEngine } from "@/engine/client";
import { t3HomeState, t3HomeTicket } from "@/ipc/links";
import { openHomeThread } from "./homeThreadDialog";
import type { T3ThreadRef } from "./t3Link";

/** What is shown of a thread of the person's own upstream app. */
export interface HomeThread {
  title: string;
  /** Running a turn now: it cannot be carried over meanwhile. */
  running: boolean;
  /** The saved conversation it runs on, when it has one dummyPlane can carry over. */
  sessionId?: string;
  messages: { role: "user" | "assistant" | "system"; text: string }[];
}

/** The latest messages shown, each cut to this many characters. */
const SHOWN = 30;
const CUT = 4000;
const SESSION = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LIVE = new Set(["queued", "starting", "running"]);

type Raw = Record<string, unknown>;
const list = (value: unknown): Raw[] => (Array.isArray(value) ? value.filter((item): item is Raw => typeof item === "object" && item !== null) : []);
const text = (value: unknown) => (typeof value === "string" ? value : "");

/** A thread's projection (`orchestration.getThreadProjection`) as shown here. */
export function homeThreadOf(projection: Raw): HomeThread {
  const thread = (projection.thread ?? {}) as Raw;
  const sessionId = list(projection.providerThreads)
    .map((provider) => text((provider.nativeThreadRef as Raw | undefined)?.nativeId))
    .find((id) => SESSION.test(id));
  const messages = list(projection.messages)
    .map((message) => ({ role: message.role === "user" ? ("user" as const) : message.role === "system" ? ("system" as const) : ("assistant" as const), text: text(message.text).slice(0, CUT) }))
    .filter((message) => message.text.trim())
    .slice(-SHOWN);
  return { title: text(thread.title), running: list(projection.runs).some((run) => LIVE.has(text(run.status))), ...(sessionId ? { sessionId } : {}), messages };
}

/**
 * Reads thread `threadId` of the person's own upstream app through the read-only connection; null when it has none such,
 * "refused" when the upstream app no longer takes the connection (revoked or expired).
 */
export async function readHomeThread(threadId: string): Promise<HomeThread | null | "refused"> {
  const granted = await t3HomeTicket();
  if (!granted) return "refused";
  const { port, ticket } = granted;
  // The ticket was got by Rust with the token, which the page never holds: the client is handed the ticket as is.
  const handed = async () => new Response(JSON.stringify({ ticket }), { status: 200, headers: { "content-type": "application/json" } });
  const connection = await connectEngine(`http://127.0.0.1:${port}`, "", { fetch: handed });
  try {
    const projection = await connection.call<Raw | null>("orchestration.getThreadProjection", { threadId });
    return projection ? homeThreadOf(projection) : null;
  } finally {
    connection.close();
  }
}

/** Shows thread `ref` of the person's own upstream app: read when connected, else the way to connect and to pick it by hand. */
export async function showHomeThread(ref: T3ThreadRef, workspaceId: string): Promise<void> {
  const state = await t3HomeState().catch(() => null);
  openHomeThread(ref, workspaceId, state?.connected === true);
}
