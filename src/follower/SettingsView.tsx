import { useEffect, useState } from "react";
import { ARRANGE_LAYOUTS, readArrangeLayout } from "@/agents/arrangeLayout";
import { fullAutoMessages } from "@/agents/fullAutoMessages";
import { loadThemeSettings, PALETTES, readThemeChoice, type ThemeChoice } from "@/app/theme";
import { InlineProblem } from "@/components/InlineProblem";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { listen } from "@/host";
import { getSetting } from "@/ipc/db";
import { FULL_AUTO_CHANGED, fullAutoState } from "@/ipc/fullAuto";
import { errorDetail } from "@/lib/errorToast";
import { settingsMessages } from "@/settings/messages";
import { SETTING_HINT, SettingRow, SettingsGroup, ToggleRow } from "@/settings/parts";
import { shellMessages } from "@/shell/messages";
import { act, notDone, settingPlace, useActOn } from "./acts";
import type { ActArgs, SettingKey, SettingValues } from "./actWire";
import { fullAutoOff } from "./changes";
import { followerMessages } from "./messages";
import { useRead } from "./useRead";

const t = followerMessages.settings;
const labels = shellMessages.settings;
const { hints, groups } = settingsMessages;
const EVERY_MS = 10_000;

const onUnlessOff = (raw: unknown) => raw !== false;
/** Each setting as its store in the window reads what is saved: nothing saved is its default. */
const READ: { [Key in SettingKey]: (raw: unknown) => SettingValues[Key] } = {
  "ui.theme": readThemeChoice,
  "ui.copyOnSelect": onUnlessOff,
  "canvas.autoArrange": (raw) => raw === true,
  "canvas.arrangeLayout": readArrangeLayout,
  "notifications.native": onUnlessOff,
  "notifications.follow": onUnlessOff,
  "notifications.finish": onUnlessOff,
  "notifications.cornerWidget": onUnlessOff,
};

async function readAll(): Promise<SettingValues> {
  const keys = Object.keys(READ) as SettingKey[];
  const values = await Promise.all(keys.map(async (key) => [key, READ[key](await getSetting<unknown>(key))] as const));
  return Object.fromEntries(values) as unknown as SettingValues;
}

/** The PC's ordinary settings. What it leaves out is changed at the PC: Rust and the window refuse it too. */
export function SettingsView() {
  const read = useRead("settings", readAll, EVERY_MS);
  const set = async <Key extends SettingKey>(key: Key, value: SettingValues[Key], was: SettingValues[Key]) => {
    await act("setting", { key, value, was } as ActArgs["setting"]);
    // Done or not, it is shown as the PC has it.
    read.again();
    if (key === "ui.theme") void loadThemeSettings();
  };
  return (
    <div className="absolute inset-x-3 top-[58px] bottom-3 overflow-y-auto rounded-xl dp-glass-strong dp-page">
      <div className="@container/form mx-auto flex max-w-4xl flex-col gap-8 px-6 py-6">
        <p className={SETTING_HINT}>{t.intro}</p>
        <FullAuto />
        {read.state === "error" && <InlineProblem place="list" title={t.failed} error={read.error} action={{ label: followerMessages.states.retry, onClick: read.again }} />}
        {read.state === "loading" && <p className={SETTING_HINT}>{followerMessages.loading}</p>}
        {read.state === "ready" && <Rows now={read.value} set={(key, value, was) => void set(key, value, was)} />}
        <p className={SETTING_HINT}>{t.more}</p>
      </div>
    </div>
  );
}

type SetOne = <Key extends SettingKey>(key: Key, value: SettingValues[Key], was: SettingValues[Key]) => void;
type SwitchKey = { [Key in SettingKey]: SettingValues[Key] extends boolean ? Key : never }[SettingKey];

function Rows({ now, set }: { now: SettingValues; set: SetOne }) {
  const toggle = (key: SwitchKey, label: string, hint: string) => <OnOff settingKey={key} label={label} hint={hint} now={now[key]} set={set} />;
  return (
    <>
      <SettingsGroup label={labels.theme}>
        <Pick settingKey="ui.theme" label={labels.theme} hint={hints.theme} now={now["ui.theme"]} options={(Object.keys(PALETTES) as ThemeChoice[]).map((one) => [one, labels.palettes[one]])} set={set} />
      </SettingsGroup>
      <SettingsGroup label={groups.alerts}>
        {toggle("notifications.native", labels.nativeNotifications, hints.nativeNotifications)}
        {toggle("notifications.follow", labels.followWaiting, hints.followWaiting)}
        {toggle("notifications.finish", labels.finishAlerts, hints.finishAlerts)}
        {toggle("notifications.cornerWidget", labels.cornerWidget, hints.cornerWidget)}
      </SettingsGroup>
      <SettingsGroup label={groups.canvas}>
        {toggle("canvas.autoArrange", labels.autoArrange, hints.autoArrange)}
        <Pick settingKey="canvas.arrangeLayout" label={labels.arrangeLayout} hint={hints.arrangeLayout} now={now["canvas.arrangeLayout"]} options={ARRANGE_LAYOUTS.map((one) => [one, labels.arrangeLayouts[one]])} set={set} />
      </SettingsGroup>
      <SettingsGroup label={groups.selecting}>{toggle("ui.copyOnSelect", settingsMessages.copyOnSelect, hints.copyOnSelect)}</SettingsGroup>
    </>
  );
}

/** How the last change of a setting goes: whether it is under way, and why it was not made. */
function useGoing(key: SettingKey) {
  const last = useActOn(settingPlace(key));
  const why = last ? notDone(last) : null;
  const words = why ?? (last?.now.state === "away" ? followerMessages.act.cut : null);
  return { under: last !== undefined && last.now.state !== "done" && why === null, words };
}

function OnOff({ settingKey, label, hint, now, set }: { settingKey: SwitchKey; label: string; hint: string; now: boolean; set: SetOne }) {
  const { under, words } = useGoing(settingKey);
  return <ToggleRow data-setting={settingKey} label={label} hint={<Hinted hint={hint} words={words} />} checked={now} disabled={under} onCheckedChange={(on) => set(settingKey, on, now)} />;
}

function Pick<Key extends "ui.theme" | "canvas.arrangeLayout">({ settingKey, label, hint, now, options, set }: { settingKey: Key; label: string; hint: string; now: SettingValues[Key]; options: (readonly [SettingValues[Key], string])[]; set: SetOne }) {
  const { under, words } = useGoing(settingKey);
  return (
    <SettingRow
      data-setting={settingKey}
      label={label}
      hint={<Hinted hint={hint} words={words} />}
      control={({ id, describedBy }) => (
        <Select value={now} disabled={under} onValueChange={(value) => set(settingKey, value as SettingValues[Key], now)}>
          <SelectTrigger id={id} size="sm" aria-describedby={describedBy} className="w-auto max-w-56 min-w-32">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {options.map(([value, name]) => (
              <SelectItem key={value} value={value}>
                {name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
    />
  );
}

const Hinted = ({ hint, words }: { hint: string; words: string | null }) => (
  <>
    {hint}
    {words && (
      <span role="alert" className="block text-dp-danger">
        {words}
      </span>
    )}
  </>
);

/** Full auto as the PC says it is, with the way to turn it off, there too when it could not be read: agents may run under it. */
function FullAuto() {
  const words = fullAutoMessages;
  const now = useRead("full-auto", fullAutoState, EVERY_MS);
  const { again } = now;
  const [going, setGoing] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  useEffect(() => {
    const heard = listen(FULL_AUTO_CHANGED, again);
    return () => void heard.then((off) => off());
  }, [again]);
  const off = async () => {
    setGoing(true);
    setFailed(null);
    await fullAutoOff().catch((error: unknown) => setFailed(errorDetail(error) || t.notOff));
    setGoing(false);
    again();
  };
  const on = now.state === "ready" ? now.value.on : null;
  const said = now.state === "loading" ? followerMessages.loading : on === null ? t.fullAutoUnread : on ? t.fullAutoOn : t.fullAutoOff;
  return (
    <SettingsGroup label={words.group}>
      <SettingRow
        data-setting="full-auto"
        label={words.label}
        labels={false}
        hint={<Hinted hint={said} words={failed} />}
        control={({ describedBy }) =>
          on === false || now.state === "loading" ? null : (
            <Button size="sm" variant="outline" aria-label={words.turnOff} aria-describedby={describedBy} disabled={going} onClick={() => void off()}>
              {t.turnOff}
            </Button>
          )
        }
      />
    </SettingsGroup>
  );
}
