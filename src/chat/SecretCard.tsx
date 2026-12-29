import { useState, type FormEvent } from "react";
import { KeyRound } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { FIELD_LABEL } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import { agentCanRead, answerSecret, secretCard, secretFailed, secretInputs, type SecretRequest } from "@/engine/secretRequest";
import { useMessages } from "@/i18n";
import { AskAnswers, AskCard, Sending } from "./AskCard";
import { chatMessages } from "./messages";
import type { ChatActions } from "./shown";

/**
 * A secret the agent needs. What is typed stays in the fields until it is sent to the engine, and goes with the card:
 * never in the conversation, the draft or an error's words. The card says when the agent's commands can read it.
 */
export function SecretCard({ request, more, send }: { request: SecretRequest; more: number; send: ChatActions["sendSecret"] }) {
  const t = useMessages(chatMessages).secret;
  const [values, setValues] = useState<Record<string, string>>({});
  const [card, setCard] = useState(() => secretCard(request));
  const inputs = secretInputs(request);
  const sending = card.status === "sending";
  const ready = inputs.every(({ key }) => values[key]?.trim());
  const reply = (what: { type: "save"; values: Readonly<Record<string, string>> } | { type: "decline" }) => {
    const { card: next, answer } = answerSecret(card, request, what);
    if (!answer) return;
    setCard(next);
    send(request.id, answer).catch((error: unknown) => setCard((now) => secretFailed(now, error)));
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    reply({ type: "save", values });
  };
  return (
    <AskCard kind="secret" asked={request.id} icon={KeyRound} title={t.title} more={more}>
      <form onSubmit={submit} autoComplete="off" className="flex min-w-0 flex-col gap-2.5">
        {request.reason && <p className="text-(length:--text-ui) leading-5 break-words text-dp-text">{request.reason}</p>}
        {inputs.map((input) => (
          <label key={input.key} className={cn(FIELD_LABEL, "flex min-w-0 flex-col gap-1")}>
            {input.label}
            <Input
              type={input.masked ? "password" : "text"}
              autoComplete="off"
              spellCheck={false}
              placeholder={input.placeholder}
              disabled={sending}
              value={values[input.key] ?? ""}
              onChange={(event) => setValues((all) => ({ ...all, [input.key]: event.target.value }))}
            />
          </label>
        ))}
        <p className="text-xs leading-4 text-dp-text-2">{agentCanRead(request) ? t.readable : t.kept}</p>
        {card.failure && (
          <p role="alert" className="text-xs leading-4 text-dp-danger">
            {card.failure === "agent_stopped" || card.failure === "already_answered" || card.failure === "not_found" ? t.over : t.failed}
          </p>
        )}
        <AskAnswers aside={sending && <Sending />}>
          <Button type="button" size="sm" variant="outline" disabled={sending} onClick={() => reply({ type: "decline" })}>
            {t.decline}
          </Button>
          <Button type="submit" size="sm" disabled={sending || !ready}>
            {t.save}
          </Button>
        </AskAnswers>
      </form>
    </AskCard>
  );
}
