import { useEffect, useRef, useState } from "react";
import { askPage } from "@/chat/client/pageAsks";
import { Button } from "@/components/ui/button";
import { useMessages } from "@/i18n";
import { setChatSetting, useChatSetting, type ChatSettings, type ReadAloud } from "../chatSettings";
import { setEngineSetting, useEngineSettings } from "../engineSettings";
import { settingsMessages } from "../messages";
import { SettingRow, SettingsGroup, ToggleRow } from "../parts";
import { ChoiceRow, choicesOf } from "./ChoiceRow";
import { SnoozeRow } from "./SnoozeRow";

/*
 * Settings > Chat: everything that is a chat's, one value for the canvas's cards and the Chat view (one Settings,
 * 2026-12-30). The rows that need the Chat view's page are left out of a browser of the person's, which has its own.
 */

type Switch = { [K in keyof ChatSettings]: ChatSettings[K] extends boolean ? K : never }[keyof ChatSettings];

function Toggle({ name, row }: { name: Switch; row: { label: string; hint: string } }) {
  const checked = useChatSetting(name);
  return <ToggleRow data-setting={name} label={row.label} hint={row.hint} checked={checked} onCheckedChange={(on) => setChatSetting(name, on)} />;
}

export function ChatSection() {
  const t = useMessages(settingsMessages).chat;
  return (
    <>
      <MessageField />
      <SettingsGroup label={t.groups.replies}>
        <Replies />
      </SettingsGroup>
      <Changes />
      <ChatList />
      <SettingsGroup label={t.groups.before}>
        <Toggle name="confirmThreadUnpin" row={t.unpin} />
        <Toggle name="confirmThreadArchive" row={t.archive} />
      </SettingsGroup>
      <Settling />
      <ReadAloudGroup />
    </>
  );
}

function MessageField() {
  const t = useMessages(settingsMessages).chat;
  const send = useChatSetting("sendShortcut");
  return (
    <SettingsGroup label={t.groups.field}>
      <ChoiceRow name="sendShortcut" label={t.send.label} hint={t.send.hints[send]} value={send} choices={choicesOf(t.send.choices)} onChoose={(value) => setChatSetting("sendShortcut", value)} />
      <Toggle name="showSkillsInSlashMenu" row={t.skills} />
    </SettingsGroup>
  );
}

function Replies() {
  const t = useMessages(settingsMessages).chat;
  const tools = useChatSetting("toolCallVisibility");
  const width = useChatSetting("chatWidth");
  const reader = useChatSetting("screenReaderAnnouncements");
  return (
    <>
      <ChoiceRow name="toolCallVisibility" label={t.tools.label} hint={t.tools.hint} value={tools} choices={choicesOf(t.tools.choices)} onChoose={(value) => setChatSetting("toolCallVisibility", value)} />
      <ChoiceRow name="chatWidth" label={t.width.label} hint={t.width.hint} value={width} choices={choicesOf(t.width.choices)} onChoose={(value) => setChatSetting("chatWidth", value)} />
      <ChoiceRow name="screenReaderAnnouncements" label={t.reader.label} hint={t.reader.hint} value={reader} choices={choicesOf(t.reader.choices)} onChoose={(value) => setChatSetting("screenReaderAnnouncements", value)} />
    </>
  );
}

function Changes() {
  const t = useMessages(settingsMessages).chat;
  const collapsed = useChatSetting("diffFilesCollapsed");
  return (
    <SettingsGroup label={t.groups.changes}>
      <Toggle name="diffIgnoreWhitespace" row={t.spaces} />
      <Toggle name="wordWrap" row={t.wrap} />
      <ChoiceRow name="diffFilesCollapsed" label={t.files.label} hint={t.files.hint} value={collapsed ? "collapsed" : "expanded"} choices={choicesOf(t.files.choices)} onChoose={(value) => setChatSetting("diffFilesCollapsed", value === "collapsed")} />
      <Toggle name="pullRequestLinksOpenInApp" row={t.pulls} />
    </SettingsGroup>
  );
}

function ChatList() {
  const t = useMessages(settingsMessages).chat;
  const grouped = useChatSetting("boringSidebarEnabled");
  const mode = useChatSetting("sidebarProjectGroupingMode");
  const order = useChatSetting("sidebarProjectSortOrder");
  // Which way repositories were combined before it was turned off, to go back to it.
  const combined = useRef<ChatSettings["sidebarProjectGroupingMode"]>(mode === "separate" ? "repository" : mode);
  if (mode !== "separate") combined.current = mode;
  return (
    <SettingsGroup label={t.groups.list}>
      <Toggle name="boringSidebarEnabled" row={t.grouped} />
      {grouped && <Toggle name="boringSidebarMultilineRows" row={t.twoLines} />}
      <ToggleRow data-setting="sidebarProjectGroupingMode" label={t.combine.label} hint={t.combine.hint} checked={mode !== "separate"} onCheckedChange={(on) => setChatSetting("sidebarProjectGroupingMode", on ? combined.current : "separate")} />
      <ChoiceRow name="sidebarProjectSortOrder" label={t.order.label} hint={t.order.hint} value={order} choices={choicesOf(t.order.choices)} onChoose={(value) => setChatSetting("sidebarProjectSortOrder", value)} />
      <Toggle name="sidebarWorkingShelfEnabled" row={t.working} />
      {/* The page's own editor, over the chat: a browser of the person's has the page's Settings for it. */}
      {"__TAURI_INTERNALS__" in window && (
        <SettingRow
          data-setting="sidebarRowLayout"
          label={t.rows.label}
          hint={t.rows.hint}
          labels={false}
          control={() => (
            <Button type="button" variant="outline" size="sm" onClick={() => askPage("sidebarRows")}>
              {t.rows.button}
            </Button>
          )}
        />
      )}
    </SettingsGroup>
  );
}

/** Settling and snoozing, which the engine applies itself to every chat: greyed until it has said what it holds. */
function Settling() {
  const t = useMessages(settingsMessages).chat;
  const values = useEngineSettings();
  const off = values === null;
  const days = values ? values.sidebarAutoSettleAfterDays : 7;
  const offered = [1, 3, 7, 14, 30];
  if (days !== null && !offered.includes(days)) offered.push(days);
  return (
    <SettingsGroup label={t.groups.settling}>
      <SnoozeRow choices={values?.snoozePresets ?? []} disabled={off} onChange={(choices) => void setEngineSetting("snoozePresets", choices)} />
      <ToggleRow data-setting="snoozeLimitedThreads" label={t.snoozeLimited.label} hint={t.snoozeLimited.hint} disabled={off} checked={values?.snoozeLimitedThreads ?? false} onCheckedChange={(on) => void setEngineSetting("snoozeLimitedThreads", on)} />
      <ToggleRow data-setting="sidebarAutoSettleOnMerge" label={t.merged.label} hint={t.merged.hint} disabled={off} checked={values?.sidebarAutoSettleOnMerge ?? true} onCheckedChange={(on) => void setEngineSetting("sidebarAutoSettleOnMerge", on)} />
      <ChoiceRow
        name="sidebarAutoSettleAfterDays"
        label={t.quiet.label}
        hint={t.quiet.hint}
        disabled={off}
        value={days === null ? "never" : String(days)}
        choices={[["never", t.quiet.never], ...offered.sort((a, b) => a - b).map((n): [string, string] => [String(n), t.quiet.after(n)])]}
        onChoose={(value) => void setEngineSetting("sidebarAutoSettleAfterDays", value === "never" ? null : Number(value))}
      />
      {days !== null && <ToggleRow data-setting="sidebarAutoSettleKeepPullRequests" label={t.keepPulls.label} hint={t.keepPulls.hint} disabled={off} checked={values?.sidebarAutoSettleKeepPullRequests ?? false} onCheckedChange={(on) => void setEngineSetting("sidebarAutoSettleKeepPullRequests", on)} />}
    </SettingsGroup>
  );
}

/** The voices this PC has, once Windows has listed them. */
function useVoices(): readonly SpeechSynthesisVoice[] {
  const [voices, setVoices] = useState<readonly SpeechSynthesisVoice[]>([]);
  useEffect(() => {
    const synth = window.speechSynthesis;
    if (!synth) return;
    const read = () => setVoices(synth.getVoices());
    read();
    synth.addEventListener("voiceschanged", read);
    return () => synth.removeEventListener("voiceschanged", read);
  }, []);
  return voices;
}

/** A list's value for "no voice chosen": a list takes no empty one. */
const OWN_VOICE = "default";

function ReadAloudGroup() {
  const t = useMessages(settingsMessages).chat;
  const reading = useChatSetting("readAloud");
  const voices = useVoices();
  const set = (patch: Partial<ReadAloud>) => setChatSetting("readAloud", { ...reading, ...patch });
  const provider = reading.provider === "off" || reading.provider === "system" ? reading.provider : "other";
  const speeds = [0.75, 1, 1.25, 1.5];
  if (!speeds.includes(reading.speed)) speeds.push(reading.speed);
  const play = () => {
    const words = new SpeechSynthesisUtterance(t.preview.sample);
    words.voice = voices.find((voice) => voice.voiceURI === reading.voice) ?? null;
    words.rate = reading.speed;
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(words);
  };
  return (
    <SettingsGroup label={t.groups.readAloud}>
      <ChoiceRow
        name="readAloud"
        label={t.voiceFrom.label}
        hint={t.voiceFrom.hint}
        value={provider}
        // A cloud voice chosen before is named and left as it is: the app sets up none.
        choices={(provider === "other" ? (["off", "system", "other"] as const) : (["off", "system"] as const)).map((one) => [one, t.voiceFrom.choices[one]] as const)}
        onChoose={(value) => value !== "other" && set({ provider: value })}
      />
      {reading.provider === "system" && (
        <>
          <ChoiceRow
            name="readAloudVoice"
            label={t.voice.label}
            hint={t.voice.hint}
            value={voices.some((voice) => voice.voiceURI === reading.voice) ? reading.voice : OWN_VOICE}
            choices={[[OWN_VOICE, t.voice.own], ...voices.map((voice): [string, string] => [voice.voiceURI, voice.name])]}
            onChoose={(value) => set({ voice: value === OWN_VOICE ? "" : value })}
          />
          <ChoiceRow name="readAloudSpeed" label={t.speed.label} hint={t.speed.hint} value={String(reading.speed)} choices={speeds.sort((a, b) => a - b).map((n): [string, string] => [String(n), t.speed.times(n)])} onChoose={(value) => set({ speed: Number(value) })} />
          <ToggleRow data-setting="readAloudSkipCode" label={t.code.label} hint={t.code.hint} checked={reading.skipCodeBlocks} onCheckedChange={(on) => set({ skipCodeBlocks: on })} />
          <SettingRow
            data-setting="readAloudPreview"
            label={t.preview.label}
            hint={t.preview.hint}
            labels={false}
            control={() => (
              <Button type="button" variant="outline" size="sm" disabled={!window.speechSynthesis} onClick={play}>
                {t.preview.play}
              </Button>
            )}
          />
        </>
      )}
    </SettingsGroup>
  );
}
