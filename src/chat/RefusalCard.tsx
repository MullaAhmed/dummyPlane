import { useState } from "react";
import { PackageX } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useMessages } from "@/i18n";
import { AskCard, Sending } from "./AskCard";
import { chatMessages } from "./messages";
import type { ChatActions, ChatShown, RefusalAnswer } from "./shown";

/**
 * What was picked for this chat is not all here, and it does not work without it until the person says so: a skill, a
 * server, a plugin or a subagent gone from this PC, or a preset that cannot be read. Picks are an agent's own for its
 * helper, so there is nothing to pick again here: go on without them, or put them back and try again.
 */
export function RefusalCard({ refusal, goOnWithout, tryAgain }: { refusal: NonNullable<ChatShown["refusal"]>; goOnWithout: ChatActions["goOnWithout"]; tryAgain: ChatActions["tryPicksAgain"] }) {
  const t = useMessages(chatMessages).refusal;
  const [sending, setSending] = useState(false);
  const [said, setSaid] = useState<RefusalAnswer>("done");
  const { missing, why } = refusal;
  const act = (what: () => Promise<RefusalAnswer>) => {
    setSending(true);
    // Taken, the card goes with the refusal; else it stands, and says so.
    void what()
      .then(setSaid, () => setSaid("later"))
      .finally(() => setSending(false));
  };
  return (
    <AskCard kind="refusal" asked={JSON.stringify(refusal)} icon={PackageX} title={missing.length > 0 ? t.title : t.unusable} more={0}>
      {missing.length > 0 ? (
        <ul className="flex max-h-36 flex-col gap-0.5 overflow-y-auto">
          {missing.map(({ kind, name }) => (
            <li key={`${kind}:${name}`} data-missing={kind} className="flex min-w-0 gap-2 text-xs leading-5">
              <span className="w-16 shrink-0 text-dp-text-2">{t.kinds[kind]}</span>
              <span className="min-w-0 font-mono break-all text-dp-text">{name}</span>
            </li>
          ))}
        </ul>
      ) : (
        why && <p className="max-h-36 overflow-y-auto text-xs leading-4 break-words text-dp-text select-text">{why}</p>
      )}
      {missing.length > 0 && <p className="text-xs leading-4 text-dp-text-2">{t.notHere}</p>}
      <div className="flex flex-wrap items-center gap-1.5">
        {missing.length > 0 && (
          <Button type="button" size="sm" data-go-on="" disabled={sending} onClick={() => act(goOnWithout)}>
            {t.goOn(missing.length)}
          </Button>
        )}
        <Button type="button" size="sm" variant="outline" data-try-picks="" disabled={sending} onClick={() => act(tryAgain)}>
          {t.again}
        </Button>
        {sending && <Sending />}
        {said !== "done" && !sending && (
          <span role="status" className="text-xs text-dp-text-2">
            {t[said]}
          </span>
        )}
      </div>
    </AskCard>
  );
}
