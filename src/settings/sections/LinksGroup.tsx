import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useMessages } from "@/i18n";
import { linkSchemeRegister, linkSchemeState, linkSchemeUnregister, t3HomeDisconnect, t3HomeState, type HomeConnection, type LinkScheme } from "@/ipc/links";
import { toastError } from "@/lib/errorToast";
import { HomeConnect } from "@/links/homeConnect";
import { linkMessages } from "@/links/messages";
import { SettingRow, SettingsGroup } from "../parts";

/**
 * General › T3 links: whether Windows opens `dummyplane://` links (the browser extension's too) with this app, and the
 * read-only connection to the person's own T3 Code, with Disconnect, which forgets it here (`src-tauri/src/t3_home.rs`).
 */
export function LinksGroup() {
  const t = useMessages(linkMessages);
  const [scheme, setScheme] = useState<LinkScheme | null>(null);
  const [home, setHome] = useState<HomeConnection | null>(null);
  const read = useCallback(() => {
    linkSchemeState().then((state) => setScheme(state ?? null), () => setScheme(null));
    t3HomeState().then((state) => setHome(state ?? null), () => setHome(null));
  }, []);
  useEffect(read, [read]);
  const act = (run: () => Promise<void>, failed: string, next?: string) =>
    run().then(
      () => {
        if (next) toast.success(next, { description: t.settings.revokeNext });
        read();
      },
      (error: unknown) => toastError(failed, { error }),
    );
  const schemeHint = scheme === null ? t.scheme.onlyWindows : scheme.ours ? t.scheme.on : scheme.registered ? t.scheme.other : t.scheme.off;
  return (
    <SettingsGroup label={t.settings.group}>
      <SettingRow
        data-setting="link-scheme"
        label={t.scheme.title}
        hint={`${t.scheme.hint}. ${schemeHint}`}
        labels={false}
        control={({ describedBy }) =>
          scheme && (
            <Button variant="outline" size="sm" aria-describedby={describedBy} onClick={() => void act(scheme.ours ? linkSchemeUnregister : linkSchemeRegister, t.scheme.failed)}>
              {scheme.ours ? t.scheme.release : t.scheme.take}
            </Button>
          )
        }
      />
      <SettingRow
        data-setting="t3-home"
        label={t.settings.home}
        hint={home?.connected && home.port !== null ? t.settings.homeOn(home.port) : t.settings.homeOff}
        labels={false}
        stacked={!home?.connected}
        control={({ describedBy }) =>
          home?.connected ? (
            <Button variant="outline" size="sm" aria-describedby={describedBy} onClick={() => void act(t3HomeDisconnect, t.home.connectFailed, t.settings.disconnected)}>
              {t.settings.disconnect}
            </Button>
          ) : (
            <HomeConnect onConnected={read} />
          )
        }
      />
    </SettingsGroup>
  );
}
