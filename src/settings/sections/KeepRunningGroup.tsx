import { useEffect } from "react";
import { refreshKeepRunning, setKeepRunning, setSignIn, useKeepRunning } from "@/app/keepRunning";
import { useMessages } from "@/i18n";
import type { SignIn } from "@/ipc/keepRunning";
import { settingsMessages } from "../messages";
import { SettingsGroup, ToggleRow } from "../parts";

/** Closing the window: whether dummyPlane goes on without it, and then whether it starts so with Windows. */
export function KeepRunningGroup() {
  const on = useKeepRunning((s) => s.on);
  const signIn = useKeepRunning((s) => s.signIn);
  useEffect(() => void refreshKeepRunning(), []);
  return <KeepRunningView on={on} signIn={signIn} onKeep={(next) => void setKeepRunning(next)} onSignIn={(next) => void setSignIn(next)} />;
}

export function KeepRunningView({ on, signIn, onKeep, onSignIn }: { on: boolean; signIn: SignIn; onKeep: (on: boolean) => void; onSignIn: (on: boolean) => void }) {
  const { groups, keepRunning: t } = useMessages(settingsMessages);
  return (
    <SettingsGroup label={groups.window}>
      <ToggleRow data-setting="keep-running" label={t.label} hint={t.hint} checked={on} onCheckedChange={onKeep} />
      {on && signIn !== "unavailable" && (
        <ToggleRow
          data-setting="sign-in"
          label={t.signIn}
          hint={t.signInHint[signIn]}
          checked={signIn === "on" || signIn === "offInWindows"}
          disabled={signIn === "otherCopy"}
          onCheckedChange={onSignIn}
        />
      )}
    </SettingsGroup>
  );
}
