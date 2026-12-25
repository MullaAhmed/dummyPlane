import { useEffect } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { messages, useMessages } from "@/i18n";
import { formatClock } from "@/i18n/format";
import { webAccessLink, type PairedBrowser } from "@/ipc/webAccess";
import { toastError } from "@/lib/errorToast";
import { ButtonRow, GroupBlock, SETTING_HINT, SettingRow, SettingsGroup, ToggleRow } from "@/settings/parts";
import { webAccessMessages } from "./messages";
import { forgetBrowser, refreshWebAccess, setWebAccess, useWebAccess } from "./store";

const REFRESH_MS = 5000;

/** The link carries a new code each time: this browser is paired as it opens, or goes straight in when it was. */
async function openInBrowser() {
  await webAccessLink()
    .then((link) => openUrl(link))
    .catch((error: unknown) => toastError(messages(webAccessMessages).notOpened, { error }));
}

async function copyLink() {
  const t = messages(webAccessMessages);
  await webAccessLink()
    .then((link) => navigator.clipboard.writeText(link))
    .then(
      () => toast.success(t.copied, { description: t.copiedNext }),
      (error: unknown) => toastError(t.notCopied, { error }),
    );
}

/** Settings › Web access: the switch, the address, and the browsers that were let in. */
export default function WebAccessSection() {
  const access = useWebAccess((s) => s.access);
  const busy = useWebAccess((s) => s.busy);
  useEffect(() => {
    const read = () => void refreshWebAccess().catch((error: unknown) => console.warn("web access was not read", error));
    read();
    // Who is connected changes with no word from the server.
    const timer = setInterval(read, REFRESH_MS);
    return () => clearInterval(timer);
  }, []);
  return <WebAccessView url={access.url} browsers={access.devices} busy={busy} onToggle={(on) => void setWebAccess(on)} onOpen={() => void openInBrowser()} onCopy={() => void copyLink()} onRemove={(id) => void forgetBrowser(id)} />;
}

export function WebAccessView({
  url,
  browsers,
  busy,
  onToggle,
  onOpen,
  onCopy,
  onRemove,
}: {
  url: string | null;
  browsers: readonly PairedBrowser[];
  busy: boolean;
  onToggle: (on: boolean) => void;
  onOpen: () => void;
  onCopy: () => void;
  onRemove: (id: string) => void;
}) {
  const t = useMessages(webAccessMessages);
  const now = Date.now();
  return (
    <>
      <SettingsGroup label={t.group}>
        <ToggleRow data-setting="web-access" label={t.toggle} hint={busy && !url ? t.turningOn : t.toggleHint} checked={url !== null} onCheckedChange={onToggle} />
        {url && (
          <GroupBlock>
            <p className="text-(length:--text-ui) leading-5 text-dp-text">{t.address}</p>
            <p data-web-address="" className="font-mono text-xs leading-5 break-all text-dp-text-2 select-text">
              {url}
            </p>
          </GroupBlock>
        )}
        {url && (
          <ButtonRow>
            <Button variant="outline" size="sm" onClick={onOpen}>
              {t.open}
            </Button>
            <Button variant="outline" size="sm" onClick={onCopy}>
              {t.copy}
            </Button>
          </ButtonRow>
        )}
      </SettingsGroup>
      {(url || browsers.length > 0) && (
        <SettingsGroup label={t.browsers}>
          {browsers.length === 0 && (
            <GroupBlock>
              <p className={SETTING_HINT}>{t.none}</p>
            </GroupBlock>
          )}
          {browsers.map((browser) => (
            <SettingRow
              key={browser.id}
              data-paired-browser={browser.id}
              label={browser.name}
              hint={browser.connected ? t.connected : t.seen(formatClock(browser.seen, now))}
              labels={false}
              control={({ describedBy }) => (
                <Button variant="outline" size="sm" aria-label={t.removeNamed(browser.name)} aria-describedby={describedBy} onClick={() => onRemove(browser.id)}>
                  {t.remove}
                </Button>
              )}
            />
          ))}
        </SettingsGroup>
      )}
    </>
  );
}
