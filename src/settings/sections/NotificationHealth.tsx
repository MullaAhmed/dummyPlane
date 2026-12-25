import { BellRing } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { useNativeNotifications } from "@/app/nativeNotifications";
import { readToastState, sendTestNotification, useOsNotify, type ToastState } from "@/app/osNotify";
import { messages, useMessages } from "@/i18n";
import { cn } from "@/lib/utils";
import { settingsMessages } from "../messages";
import { GroupBlock, SETTING_HINT } from "../parts";

const wordsOf = () => messages(settingsMessages).windowsNotifications;
type Words = ReturnType<typeof wordsOf>;

/** What Windows' setting for the app means, in plain words, and whether it is trouble. */
export function healthLine(t: Words, state: ToastState | null, refused: string | null): { text: string; trouble: boolean } {
  const setting = state?.setting;
  if (refused && (setting === "enabled" || setting === "notYet")) return { text: t.refused(refused), trouble: true };
  // Windows says "enabled" of an id it does not know, and drops what is sent under it.
  if (state && !state.registered) return { text: t.unregistered, trouble: true };
  switch (setting) {
    case "enabled":
      return { text: t.ok, trouble: false };
    case "notYet":
      return { text: t.notYet, trouble: false };
    case "disabledForApplication":
      return { text: t.disabledForApplication, trouble: true };
    case "disabledForUser":
      return { text: t.disabledForUser, trouble: true };
    case "disabledByGroupPolicy":
      return { text: t.disabledByGroupPolicy, trouble: true };
    case "disabledByManifest":
      return { text: t.disabledByManifest, trouble: true };
    default:
      return { text: refused ? t.refused(refused) : t.unknown, trouble: refused !== null };
  }
}

/**
 * Under "Windows notifications": whether Windows lets them through for this app, in plain words, read again each time
 * Settings opens, and "Send a test". Off, it says nothing is registered.
 */
export function NotificationHealth() {
  const t = useMessages(settingsMessages).windowsNotifications;
  const enabled = useNativeNotifications();
  const { state, refused } = useOsNotify();
  const [sent, setSent] = useState(false);
  useEffect(() => {
    void readToastState();
  }, [enabled]);
  if (!enabled) {
    return (
      <GroupBlock>
        <p data-notification-health="off" className={SETTING_HINT}>
          {t.off}
        </p>
      </GroupBlock>
    );
  }
  const { text, trouble } = healthLine(t, state, refused);
  const test = async () => {
    setSent(false);
    // One that did not go out is told by the line above, once.
    setSent((await sendTestNotification(t.testTitle, t.testBody)) === null);
  };
  return (
    <GroupBlock className="flex flex-col gap-2">
      <p data-notification-health={trouble ? "trouble" : "ok"} role={trouble ? "alert" : undefined} className={cn(SETTING_HINT, trouble && "text-dp-danger")}>
        {text}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <Button data-notification-test variant="outline" size="sm" onClick={() => void test()}>
          <BellRing aria-hidden />
          {t.test}
        </Button>
        {sent && (
          <span role="status" className={SETTING_HINT}>
            {t.sent}
          </span>
        )}
      </div>
    </GroupBlock>
  );
}
