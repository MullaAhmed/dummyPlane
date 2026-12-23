/* The switch of the built-in browser (Windows): on, a chat's tabs are the app's own; off, the engine's streamed browser. */
import { useEffect, useState } from "react";
import { InlineProblem } from "@/components/InlineProblem";
import { onWindows, refreshBackend } from "@/engine/browser/backend";
import { useMessages } from "@/i18n";
import { logError } from "@/lib/errorToast";
import { nativeBrowserSetting, setNativeBrowserSetting } from "@/ipc/nativeBrowser";
import { ToggleRow } from "@/settings/parts";
import { browserMessages } from "./messages";

/** The row, shown on Windows only. It reads the setting when it opens, and asks the browser's choice again once it is changed. */
export function NativeBrowserRow({ windows = onWindows() }: { windows?: boolean }) {
  const n = useMessages(browserMessages).native;
  const [on, setOn] = useState<boolean | null>(null);
  const [failed, setFailed] = useState<unknown>();
  useEffect(() => {
    if (!windows) return;
    let over = false;
    nativeBrowserSetting().then(
      (value) => !over && setOn(value),
      (error: unknown) => logError("the built-in browser's setting was not read", error),
    );
    return () => {
      over = true;
    };
  }, [windows]);
  if (!windows || on === null) return null;
  return (
    <>
      <ToggleRow
        data-setting="native-browser"
        label={n.setting}
        hint={n.settingHint}
        checked={on}
        onCheckedChange={(next) => {
          setOn(next);
          setFailed(undefined);
          setNativeBrowserSetting(next).then(
            () => void refreshBackend(),
            (error: unknown) => {
              logError("the built-in browser's setting was not changed", error);
              setOn(!next);
              setFailed(error);
            },
          );
        }}
      />
      {failed !== undefined && <InlineProblem place="band" title={n.settingFailed} error={failed} />}
    </>
  );
}
