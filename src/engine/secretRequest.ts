/*
 * Code from upstream v0.1.16, packages/client-runtime/src/secretRequest.ts, cut down for dummyPlane.
 * Copyright (c) 2026 T3 Tools Inc. MIT License: see src/engine/ported/LICENSE.
 */

/**
 * The card where the agent asks for a secret (the engine's `secret_request` turn item). What is typed goes into the
 * answer to the engine and nowhere else: not into the card's state, and not into the words of a failure.
 */

export interface SecretField {
  name: string;
  label: string;
  placeholder?: string;
  /** False shows what is typed, such as an email address; masked otherwise. */
  secret?: boolean;
}

export interface SecretRequest {
  id: string;
  label: string;
  reason: string;
  placeholder?: string;
  /** `file`: the agent's commands can read the value. */
  delivery?: "file";
  /** Without fields the card asks for one value. */
  fields?: readonly SecretField[];
  status: "pending" | "saved" | "declined" | "cancelled";
}

/** The engine's refusals of an answer, by its `reason`. */
const REFUSALS = ["load_failed", "not_found", "already_answered", "fields_mismatch", "agent_stopped", "store_failed", "record_failed"] as const;

/** A code, not the error's words: the card says it in the app's own, and nothing typed can come with it. */
export type SecretFailure = (typeof REFUSALS)[number] | "unknown";

export interface SecretCard {
  requestId: string;
  status: "open" | "sending" | "saved" | "declined" | "ended";
  /** Why the last answer did not reach the engine. */
  failure: SecretFailure | null;
}

export interface SecretInput {
  /** The field's name, or "" for a request without fields. */
  key: string;
  label: string;
  /** "" where the request names none. */
  placeholder: string;
  masked: boolean;
}

/** What the engine is called with. */
export type SecretAnswer = { type: "save"; secret: string } | { type: "save"; values: Record<string, string> } | { type: "decline" };

export function secretCard(request: SecretRequest): SecretCard {
  const status = request.status === "pending" ? "open" : request.status === "cancelled" ? "ended" : request.status;
  return { requestId: request.id, status, failure: null };
}

/** The inputs the card shows: none once the request is answered or ended. */
export function secretInputs(request: SecretRequest): SecretInput[] {
  if (request.status !== "pending") return [];
  if (!request.fields) return [{ key: "", label: request.label, placeholder: request.placeholder ?? "", masked: true }];
  return request.fields.map((field) => ({ key: field.name, label: field.label, placeholder: field.placeholder ?? "", masked: field.secret !== false }));
}

/**
 * The person pressed Save (with the values by input key) or Decline. `answer` is null while a value is missing, while an
 * answer is on its way, and once the request is over; the card then stays as it was.
 */
export function answerSecret(
  card: SecretCard,
  request: SecretRequest,
  reply: { type: "save"; values: Readonly<Record<string, string>> } | { type: "decline" },
): { card: SecretCard; answer: SecretAnswer | null } {
  const unchanged = { card, answer: null };
  if (card.status !== "open" || request.status !== "pending" || card.requestId !== request.id) return unchanged;
  const sending: SecretCard = { ...card, status: "sending", failure: null };
  if (reply.type === "decline") return { card: sending, answer: { type: "decline" } };
  // Own keys only: a field may be named `constructor`.
  const values = secretInputs(request).map(({ key }) => [key, Object.prototype.hasOwnProperty.call(reply.values, key) ? reply.values[key].trim() : ""] as const);
  if (values.length === 0 || values.some(([, value]) => !value)) return unchanged;
  return { card: sending, answer: request.fields ? { type: "save", values: Object.fromEntries(values) } : { type: "save", secret: values[0][1] } };
}

/** The refusal named anywhere in the engine's cause, however it is wrapped. */
function refusal(cause: unknown, depth = 0): SecretFailure | undefined {
  if (typeof cause !== "object" || cause === null || depth > 8) return undefined;
  const { _tag, reason } = cause as { _tag?: unknown; reason?: unknown };
  if (_tag === "SecretRequestError") return REFUSALS.find((known) => known === reason);
  for (const inner of Object.values(cause)) {
    const found = refusal(inner, depth + 1);
    if (found) return found;
  }
  return undefined;
}

/**
 * The answer did not reach the engine: the card opens again. Only the engine's known refusals are told apart; anything
 * else could repeat what was typed, so it reads as a general failure.
 */
export function secretFailed(card: SecretCard, error: unknown): SecretCard {
  // A request answered or ended meanwhile is not opened again.
  if (card.status !== "sending") return card;
  return { ...card, status: "open", failure: refusal((error as { cause?: unknown } | null | undefined)?.cause) ?? "unknown" };
}

/** The card must then not say the value is hidden from the agent. */
export function agentCanRead(request: SecretRequest): boolean {
  return request.delivery === "file";
}
