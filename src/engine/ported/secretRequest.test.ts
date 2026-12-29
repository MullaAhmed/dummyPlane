/*
 * Cases ported from upstream v0.1.16, packages/client-runtime/src/secretRequest.test.ts,
 * rewritten against dummyPlane's own code.
 * Copyright (c) 2026 T3 Tools Inc. MIT License: see src/engine/ported/LICENSE.
 */
import { describe, expect, it } from "vitest";
import { EngineCallError } from "../connection";
import { agentCanRead, answerSecret, secretCard, secretFailed, secretInputs, type SecretRequest } from "../secretRequest";

const token: SecretRequest = { id: "item-1", label: "Deploy token", reason: "To deploy example-project", status: "pending" };
const login: SecretRequest = {
  ...token,
  delivery: "file",
  fields: [
    { name: "email", label: "Email", secret: false },
    { name: "password", label: "Password" },
  ],
};
const SECRET = "whsec_do_not_show";
const save = (values: Record<string, string>) => ({ type: "save" as const, values });
const answer = (request: SecretRequest, values: Record<string, string>) => answerSecret(secretCard(request), request, save(values)).answer;

describe("a card where the agent asks for a secret", () => {
  it("answers with the value trimmed, and not at all with a blank one", () => {
    expect(secretInputs(token)).toEqual([expect.objectContaining({ key: "", label: "Deploy token", masked: true })]);
    expect(answer(token, { "": `  ${SECRET} ` })).toEqual({ type: "save", secret: SECRET });
    expect(answer(token, { "": "   " })).toBeNull();
    expect(answerSecret(secretCard(token), token, save({ "": "" })).card.status).toBe("open");
  });

  it("with several fields answers only once each has a value, masked unless the field is not secret", () => {
    expect(secretInputs(login).map((input) => [input.key, input.masked])).toEqual([
      ["email", false],
      ["password", true],
    ]);
    expect(answer(login, { email: "someone@example.com" })).toBeNull();
    expect(answer(login, { email: "someone@example.com ", password: SECRET })).toEqual({ type: "save", values: { email: "someone@example.com", password: SECRET } });
    // A field named like a member every object has is empty until typed, not that member.
    expect(answer({ ...token, fields: [{ name: "constructor", label: "Key" }] }, {})).toBeNull();
  });

  it("keeps nothing of what was typed, and sends it once", () => {
    const first = answerSecret(secretCard(token), token, save({ "": SECRET }));
    expect(first.card.status).toBe("sending");
    expect(JSON.stringify(first.card)).not.toContain(SECRET);
    const second = answerSecret(first.card, token, save({ "": SECRET }));
    expect(second.answer).toBeNull();
    expect(second.card).toEqual(first.card);
  });

  it("never repeats what was typed when saying why the answer failed", () => {
    const sending = answerSecret(secretCard(token), token, save({ "": SECRET })).card;
    const echoes = [
      new Error(`Expected string, got "${SECRET}"`),
      new EngineCallError(`Invalid request: ${SECRET}`, [{ _tag: "Die", defect: { secret: SECRET } }]),
      `could not send ${SECRET}`,
    ];
    for (const error of echoes) {
      const card = secretFailed(sending, error);
      // Open again, so it can be retried.
      expect(card.status).toBe("open");
      expect(card.failure).toBeTruthy();
      expect(JSON.stringify(card)).not.toContain(SECRET);
    }
    const refused = new EngineCallError("SecretRequestError", [{ _tag: "Fail", error: { _tag: "SecretRequestError", reason: "already_answered" } }]);
    // A refusal the engine names is worded as itself, not as the general failure.
    expect(secretFailed(sending, refused).failure).not.toBe(secretFailed(sending, undefined).failure);
  });

  it("does not promise to hide a value the agent's commands can read", () => {
    expect(agentCanRead(login)).toBe(true);
    expect(agentCanRead(token)).toBe(false);
  });

  it("takes no answer once declined, answered or ended, and only shows how it ended", () => {
    const declined = answerSecret(secretCard(token), token, { type: "decline" });
    expect(declined.answer).toEqual({ type: "decline" });
    for (const [status, shown] of [
      ["saved", "saved"],
      ["declined", "declined"],
      ["cancelled", "ended"],
    ] as const) {
      const over = { ...token, status };
      expect(secretCard(over).status).toBe(shown);
      expect(secretInputs(over)).toEqual([]);
      expect(answer(over, { "": SECRET })).toBeNull();
    }
  });
});
