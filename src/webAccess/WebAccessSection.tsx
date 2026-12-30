import { useEffect, useState } from "react";
import { openUrl } from "@/host";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { messages, useMessages } from "@/i18n";
import { formatClock } from "@/i18n/format";
import { webAccessLink, type PairedBrowser, type PairingLink, type WebAccess, type Way } from "@/ipc/webAccess";
import { toastError } from "@/lib/errorToast";
import { ButtonRow, GroupBlock, SETTING_HINT, SettingRow, SettingsGroup, ToggleRow } from "@/settings/parts";
import { webAccessMessages } from "./messages";
import { QR_INK } from "./qrInk";
import { forgetBrowser, refreshWebAccess, setReach, setWebAccess, useWebAccess, type FarWay } from "./store";

const REFRESH_MS = 5000;

/** The link carries a new code each time: this browser is paired as it opens, or goes straight in when it was. */
async function openInBrowser() {
  await webAccessLink("pc")
    .then(({ url }) => openUrl(url))
    .catch((error: unknown) => toastError(messages(webAccessMessages).notOpened, { error }));
}

async function copyLink(made?: string) {
  const t = messages(webAccessMessages);
  await (made ? Promise.resolve(made) : webAccessLink("pc").then(({ url }) => url))
    .then((link) => navigator.clipboard.writeText(link))
    .then(
      () => toast.success(t.copied, { description: t.copiedNext }),
      (error: unknown) => toastError(t.notCopied, { error }),
    );
}

/** A pairing link on the screen: whose way it is for, and when it was made and ends. */
export interface Shown {
  way: FarWay;
  link: PairingLink;
  made: number;
  expired: boolean;
}

/** The link that is shown, one at a time: gone once it paired a device or its way closed, and marked when it is too old. */
function useShownLink(access: WebAccess) {
  const [shown, setShown] = useState<Shown | null>(null);
  useEffect(() => {
    if (!shown || shown.expired) return;
    const timer = setTimeout(() => setShown({ ...shown, expired: true }), Math.max(0, shown.made + shown.link.seconds * 1000 - Date.now()));
    return () => clearTimeout(timer);
  }, [shown]);
  const used = shown && access.devices.some((d) => d.way === shown.way && d.paired >= shown.made);
  const closed = shown && !(access[shown.way].url && shown.link.url.startsWith(`${access[shown.way].url}/`));
  if (used || closed) setShown(null);
  const make = (way: FarWay) => {
    const made = Date.now();
    void webAccessLink(way).then(
      (link) => setShown({ way, link, made, expired: false }),
      (error: unknown) => toastError(messages(webAccessMessages).noLink, { error }),
    );
  };
  return { shown: used || closed ? null : shown, make, hide: () => setShown(null) };
}

/** Settings › Web access: the switch and the address on this PC, the ways from other devices, and the browsers let in. */
export default function WebAccessSection() {
  const access = useWebAccess((s) => s.access);
  const turning = useWebAccess((s) => s.turning);
  const link = useShownLink(access);
  useEffect(() => {
    const read = () => void refreshWebAccess().catch((error: unknown) => console.warn("web access was not read", error));
    read();
    // Who is connected changes with no word from the server.
    const timer = setInterval(read, REFRESH_MS);
    return () => clearInterval(timer);
  }, []);
  return (
    <WebAccessView
      access={access}
      turning={turning}
      shown={link.shown}
      onToggle={(on) => void setWebAccess(on)}
      onReach={(way, on) => void setReach(way, on)}
      onOpen={() => void openInBrowser()}
      onCopy={(made) => void copyLink(made)}
      onPair={link.make}
      onHide={link.hide}
      onRemove={(id) => void forgetBrowser(id)}
    />
  );
}

export interface WebAccessViewProps {
  access: WebAccess;
  turning: readonly Way[];
  shown: Shown | null;
  onToggle: (on: boolean) => void;
  onReach: (way: FarWay, on: boolean) => void;
  onOpen: () => void;
  /** Copies `made`, or a new link for this PC. */
  onCopy: (made?: string) => void;
  onPair: (way: FarWay) => void;
  onHide: () => void;
  onRemove: (id: string) => void;
}

const chatsOnly = (browser: PairedBrowser) => !browser.rights.includes("app");

function Address({ url }: { url: string }) {
  const t = useMessages(webAccessMessages);
  return (
    <>
      <p className="text-(length:--text-ui) leading-5 text-dp-text">{t.address}</p>
      <p data-web-address="" className="font-mono text-xs leading-5 break-all text-dp-text-2 select-text">
        {url}
      </p>
    </>
  );
}

export function WebAccessView(props: WebAccessViewProps) {
  const { access, turning, onToggle, onOpen, onCopy, onRemove } = props;
  const { url, devices: browsers } = access;
  const t = useMessages(webAccessMessages);
  const now = Date.now();
  return (
    <>
      <SettingsGroup label={t.group}>
        <ToggleRow data-setting="web-access" label={t.toggle} hint={turning.includes("pc") && !url ? t.turningOn : t.toggleHint} checked={url !== null} onCheckedChange={onToggle} />
        {url && (
          <GroupBlock>
            <Address url={url} />
          </GroupBlock>
        )}
        {url && (
          <ButtonRow>
            <Button variant="outline" size="sm" onClick={onOpen}>
              {t.open}
            </Button>
            <Button variant="outline" size="sm" onClick={() => onCopy()}>
              {t.copy}
            </Button>
          </ButtonRow>
        )}
      </SettingsGroup>
      {url && (
        <SettingsGroup label={t.far}>
          <GroupBlock>
            <p className={SETTING_HINT}>{t.farRisk}</p>
          </GroupBlock>
          <ReachRows way="wifi" hint={t.wifiHint} risk={t.wifiRisk} {...props} />
          <ReachRows way="tailscale" hint={t.tailscaleHint} {...props} />
        </SettingsGroup>
      )}
      {(url || browsers.length > 0) && (
        <SettingsGroup label={t.browsers} data-setting="paired-browsers">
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
              hint={[t.ways[browser.way], browser.connected ? t.connected : t.seen(formatClock(browser.seen, now)), ...(chatsOnly(browser) ? [t.chatsOnly] : [])].join(" · ")}
              labels={false}
              control={({ describedBy }) => (
                <Button variant="outline" size="sm" aria-label={t.removeNamed(browser.name)} aria-describedby={describedBy} onClick={() => onRemove(browser.id)}>
                  {t.remove}
                </Button>
              )}
            />
          ))}
          {browsers.some(chatsOnly) && (
            <GroupBlock>
              <p className={SETTING_HINT}>{t.chatsOnlyWhy}</p>
            </GroupBlock>
          )}
        </SettingsGroup>
      )}
    </>
  );
}

/** One way from other devices: its switch, then its address and a link to pair by, or what is in the way. */
function ReachRows({ way, hint, risk, access, turning, shown, onReach, onCopy, onPair, onHide }: WebAccessViewProps & { way: FarWay; hint: string; risk?: string }) {
  const t = useMessages(webAccessMessages);
  const { on, url, problem } = access[way];
  const opening = turning.includes(way) && !on;
  const link = shown?.way === way ? shown : null;
  return (
    <>
      <ToggleRow data-setting={`web-access-${way}`} label={t.ways[way]} hint={hint} checked={on || opening} onCheckedChange={(next) => onReach(way, next)} />
      {risk && (
        <GroupBlock>
          <p className={SETTING_HINT}>{risk}</p>
        </GroupBlock>
      )}
      {(opening || (on && !url)) && (
        <GroupBlock>
          <p role="status" data-reach-problem={problem ?? ""} className="text-(length:--text-ui) leading-5 text-pretty text-dp-text">
            {problem ? t.problems[problem] : t.opening}
          </p>
        </GroupBlock>
      )}
      {on && problem && problem !== "noNetwork" && (
        <ButtonRow>
          <Button variant="outline" size="sm" disabled={turning.includes(way)} onClick={() => onReach(way, true)}>
            {problem === "otherNetwork" ? t.allowHere : t.retry}
          </Button>
        </ButtonRow>
      )}
      {on && url && (
        <GroupBlock>
          <Address url={url} />
          {way === "wifi" && <p className={SETTING_HINT}>{t.firewall}</p>}
        </GroupBlock>
      )}
      {on && url && !link && (
        <ButtonRow>
          <Button variant="outline" size="sm" aria-label={t.pairNamed(t.ways[way])} onClick={() => onPair(way)}>
            {t.pair}
          </Button>
        </ButtonRow>
      )}
      {on && url && link && (
        <GroupBlock className="flex flex-wrap items-start gap-4">
          {!link.expired && (
            // The margin of 4 is part of the code.
            <svg role="img" aria-label={t.qr} viewBox={`-4 -4 ${link.link.qr.size + 8} ${link.link.qr.size + 8}`} shapeRendering="crispEdges" style={{ background: QR_INK.ground }} className="size-44 shrink-0 rounded-md">
              <path d={link.link.qr.path} fill={QR_INK.dark} />
            </svg>
          )}
          <div className="flex min-w-48 flex-1 flex-col gap-2">
            {link.expired ? (
              <p role="status" className="text-(length:--text-ui) leading-5 text-dp-text">
                {t.expired}
              </p>
            ) : (
              <>
                <p className="text-(length:--text-ui) leading-5 text-pretty text-dp-text">{t.scan}</p>
                <p data-pairing-link="" className="font-mono text-xs leading-5 break-all text-dp-text-2 select-text">
                  {link.link.url}
                </p>
                <p className={SETTING_HINT}>{t.gives}</p>
                <p className={SETTING_HINT}>{t.once}</p>
              </>
            )}
            <div className="flex flex-wrap gap-2">
              {!link.expired && (
                <Button variant="outline" size="sm" onClick={() => onCopy(link.link.url)}>
                  {t.copy}
                </Button>
              )}
              <Button variant="outline" size="sm" onClick={() => onPair(way)}>
                {t.newLink}
              </Button>
              <Button variant="ghost" size="sm" onClick={onHide}>
                {t.hide}
              </Button>
            </div>
          </div>
        </GroupBlock>
      )}
    </>
  );
}
