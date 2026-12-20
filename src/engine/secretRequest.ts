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

export interface SecretCard {
  requestId: string;
  status: "open" | "sending" | "saved" | "declined" | "ended";
  /** Why the last answer did not reach the engine. */
  failure: string | null;
}

export interface SecretInput {
  /** The field's name, or "" for a request without fields. */
  key: string;
  label: string;
  placeholder: string;
  masked: boolean;
}

/** What the engine is called with. */
export type SecretAnswer = { type: "save"; secret: string } | { type: "save"; values: Record<string, string> } | { type: "decline" };

export function secretCard(_request: SecretRequest): SecretCard {
  throw new Error("secretCard is not written yet");
}

/** The inputs the card shows: none once the request is answered or ended. */
export function secretInputs(_request: SecretRequest): SecretInput[] {
  throw new Error("secretInputs is not written yet");
}

/**
 * The person pressed Save (with the values by input key) or Decline. `answer` is null while a value is missing, while an
 * answer is on its way, and once the request is over; the card then stays as it was.
 */
export function answerSecret(
  _card: SecretCard,
  _request: SecretRequest,
  _reply: { type: "save"; values: Readonly<Record<string, string>> } | { type: "decline" },
): { card: SecretCard; answer: SecretAnswer | null } {
  throw new Error("answerSecret is not written yet");
}

/**
 * The answer did not reach the engine: the card opens again. Only the engine's known refusals are worded from the error;
 * anything else could repeat what was typed, so it reads as a general failure.
 */
export function secretFailed(_card: SecretCard, _error: unknown): SecretCard {
  throw new Error("secretFailed is not written yet");
}

/** The card must then not say the value is hidden from the agent. */
export function agentCanRead(_request: SecretRequest): boolean {
  throw new Error("agentCanRead is not written yet");
}
