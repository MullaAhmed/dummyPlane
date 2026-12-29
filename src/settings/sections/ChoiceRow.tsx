import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { SettingRow } from "../parts";

/** A choice among a few values: a row with its list at the right (docs/design-system.md, Settings). */
export function ChoiceRow<V extends string>({
  name,
  label,
  hint,
  value,
  choices,
  onChoose,
  disabled,
}: {
  /** The row's `data-setting`: what a link into Settings finds it by. */
  name: string;
  label: string;
  hint?: string;
  value: V;
  choices: readonly (readonly [V, string])[];
  onChoose: (value: V) => void;
  disabled?: boolean;
}) {
  return (
    <SettingRow
      data-setting={name}
      label={label}
      hint={hint}
      control={({ id, describedBy }) => (
        <Select value={value} onValueChange={(next) => onChoose(next as V)} disabled={disabled}>
          <SelectTrigger id={id} size="sm" aria-describedby={describedBy} className="w-auto max-w-56 min-w-32">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {choices.map(([choice, words]) => (
              <SelectItem key={choice} value={choice}>
                {words}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
    />
  );
}

/** The choices of a record of words, in its order. */
export const choicesOf = <V extends string>(words: Readonly<Record<V, string>>): [V, string][] => Object.entries(words) as [V, string][];
