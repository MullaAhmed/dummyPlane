import { useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { SnoozeSetting } from "@/engine/manage/snooze";
import { useMessages } from "@/i18n";
import { timeOfDay } from "@/i18n/format";
import { IconButton } from "@/shell/buttons";
import { LONGEST_SNOOZE, MOST_SNOOZE_CHOICES } from "../engineSettings";
import { settingsMessages } from "../messages";
import { GroupBlock, SettingRow } from "../parts";

type Unit = "minutes" | "hours" | "days";
const MINUTES: Record<Unit, number> = { minutes: 1, hours: 60, days: 24 * 60 };

/** A length of time in the largest unit that holds it whole: 180 minutes is 3 hours. */
export const inUnits = (minutes: number): { amount: number; unit: Unit } => {
  const unit = minutes % MINUTES.days === 0 ? "days" : minutes % MINUTES.hours === 0 ? "hours" : "minutes";
  return { amount: minutes / MINUTES[unit], unit };
};

/**
 * Settings > Chat > "Snooze choices": the lengths and times a chat's snooze menu offers. The row says them in a line;
 * "Edit" opens them under it, each saved as it is changed.
 */
export function SnoozeRow({ choices, onChange, disabled }: { choices: readonly SnoozeSetting[]; onChange: (choices: SnoozeSetting[]) => void; disabled?: boolean }) {
  const t = useMessages(settingsMessages).chat.snooze;
  const [open, setOpen] = useState(false);
  const clock = (time: string) => {
    const [hours, minutes] = time.split(":").map(Number);
    return timeOfDay(new Date(2000, 0, 1, hours, minutes));
  };
  // "today" and "tomorrow" inside the line; a weekday keeps its capital.
  const day = (one: keyof typeof t.days) => (one === "today" || one === "tomorrow" ? t.days[one].toLowerCase() : t.days[one]);
  const line = choices.map((one) => (one.kind === "after" ? t.inTime(inUnits(one.minutes).amount, inUnits(one.minutes).unit) : `${day(one.day)} ${clock(one.time)}`)).join(", ");
  const set = (at: number, next: SnoozeSetting) => onChange(choices.map((one, i) => (i === at ? next : one)));
  return (
    <>
      <SettingRow
        data-setting="snooze-choices"
        label={t.label}
        hint={line ? line.charAt(0).toUpperCase() + line.slice(1) : t.none}
        labels={false}
        control={() => (
          <Button type="button" variant="outline" size="sm" aria-expanded={open} disabled={disabled} onClick={() => setOpen((was) => !was)}>
            {open ? t.done : t.edit}
          </Button>
        )}
      />
      {open && !disabled && (
        <GroupBlock>
          <ul className="flex flex-col gap-2">
            {choices.map((one, at) => (
              // By its place: a choice has no name of its own, and two may be the same while one is being changed.
              <li key={at} data-snooze-choice="" className="flex flex-wrap items-center gap-2">
                <Select
                  value={one.kind === "after" ? "after" : one.day}
                  onValueChange={(when) => set(at, when === "after" ? { kind: "after", minutes: 60 } : { kind: "at", day: when as Extract<SnoozeSetting, { kind: "at" }>["day"], time: one.kind === "at" ? one.time : "09:00" })}
                >
                  <SelectTrigger size="sm" aria-label={t.when(at + 1)} className="w-32">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="after">{t.after}</SelectItem>
                    {Object.entries(t.days).map(([day, words]) => (
                      <SelectItem key={day} value={day}>
                        {words}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {one.kind === "after" ? (
                  <>
                    <Input
                      // Its own value while it is typed: saved as the field is left, or on Enter.
                      key={one.minutes}
                      type="number"
                      min={1}
                      aria-label={t.amount(at + 1)}
                      defaultValue={inUnits(one.minutes).amount}
                      onBlur={(event) => {
                        const amount = Math.round(Number(event.currentTarget.value));
                        if (amount >= 1) set(at, { kind: "after", minutes: Math.min(LONGEST_SNOOZE, amount * MINUTES[inUnits(one.minutes).unit]) });
                        else event.currentTarget.value = String(inUnits(one.minutes).amount);
                      }}
                      onKeyDown={(event) => event.key === "Enter" && event.currentTarget.blur()}
                      className="h-7 w-20"
                    />
                    <Select value={inUnits(one.minutes).unit} onValueChange={(unit) => set(at, { kind: "after", minutes: Math.min(LONGEST_SNOOZE, inUnits(one.minutes).amount * MINUTES[unit as Unit]) })}>
                      <SelectTrigger size="sm" aria-label={t.unit(at + 1)} className="w-28">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {Object.entries(t.units).map(([unit, words]) => (
                          <SelectItem key={unit} value={unit}>
                            {words}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </>
                ) : (
                  <Input type="time" aria-label={t.time(at + 1)} value={one.time} onChange={(event) => event.currentTarget.value && set(at, { ...one, time: event.currentTarget.value })} className="h-7 w-32" />
                )}
                <IconButton label={t.remove(at + 1)} onClick={() => onChange(choices.filter((_, i) => i !== at))} className="ml-auto">
                  <Trash2 />
                </IconButton>
              </li>
            ))}
          </ul>
          <Button type="button" variant="outline" size="sm" className="mt-2" disabled={choices.length >= MOST_SNOOZE_CHOICES} onClick={() => onChange([...choices, { kind: "after", minutes: 60 }])}>
            <Plus /> {t.add}
          </Button>
        </GroupBlock>
      )}
    </>
  );
}
