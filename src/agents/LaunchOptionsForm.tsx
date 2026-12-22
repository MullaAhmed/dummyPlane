import { useId, type ReactNode } from "react";
import { FolderOpen } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useMessages } from "@/i18n";
import type { ShellKind } from "@/ipc/pty";
import { cn } from "@/lib/utils";
import { Hint } from "@/shell/buttons";
import { SHELL_LABELS } from "@/nodes/terminal/launch";
import { SwitchRow } from "@/canvas/SwitchRow";
import type { LaunchOptions } from "./launchAgent";
import { pickFolder } from "./launchFolder";
import { agentsMessages } from "./messages";
import { FIELD, MenuBack, NOTE } from "./menuRows";

const withoutRemote = ({ remoteControl: _, ...rest }: LaunchOptions): LaunchOptions => rest;

// A field's name: a native label in the section label's style (shadcn's Label would resize it, and .dp-label is never resized), as in the loops dialog.
const LABEL = "dp-label";

/** Folder, shell and title of the next launch, and the command of a Custom one. */
export function LaunchOptionsForm(props: {
  value: LaunchOptions;
  shells: ShellKind[];
  onChange: (value: LaunchOptions) => void;
  /** Only a Custom terminal runs its command (pty `agent_command`): every other agent ignores it, so the field is not shown for them. */
  showCommand: boolean;
  /** The agents' options: Remote Control can be asked for the next Claude, which then opens as a terminal. */
  showRemote?: boolean;
  /** Why the folder cannot be changed (a mission's agent stays in its worktree): the folder is shown as it is, with this under it, and Browse is gone. */
  folderLocked?: string;
  onBack?: () => void;
  /** The back button's label, which names the view. */
  title?: string;
  footer?: ReactNode;
  className?: string;
}) {
  const { value, shells, onChange, showCommand, showRemote, folderLocked, onBack, title, footer, className } = props;
  const t = useMessages(agentsMessages).options;
  const id = useId();
  const set = (patch: Partial<LaunchOptions>) => onChange({ ...value, ...patch });
  // In the ＋ menu (a view with its Back), labels and notes sit on the menu's text column, the fields' boxes 8 px further
  // out, as the rows' fills are; in a dialog they keep the dialog's one edge with its title.
  const label = cn(LABEL, onBack && "px-2");
  const note = cn(NOTE, !onBack && "px-0");
  const browse = async () => {
    const picked = await pickFolder(value.cwd);
    if (picked) set({ cwd: picked });
  };

  return (
    <div className={cn("grid gap-3", className)}>
      {onBack && <MenuBack onClick={onBack}>{title ?? t.title}</MenuBack>}
      {/* What a Custom terminal is for comes first; the rest only says where and how it runs. */}
      {showCommand && (
        <div className="grid gap-1">
          <label htmlFor={`${id}-command`} className={label}>
            {t.command}
          </label>
          <Input
            id={`${id}-command`}
            autoFocus
            value={value.command}
            onChange={(e) => set({ command: e.target.value })}
            placeholder="npm run dev"
            spellCheck={false}
            autoComplete="off"
            aria-describedby={`${id}-command-hint`}
            className={cn(FIELD, "font-mono text-xs md:text-xs")}
          />
          <p id={`${id}-command-hint`} className={note}>
            {t.commandHint}
          </p>
        </div>
      )}
      <div className="grid gap-1">
        <label htmlFor={`${id}-folder`} className={label}>
          {t.folder}
        </label>
        <div className="flex gap-1">
          {/* Read-only, not disabled: the path stays focusable and selectable to copy it. */}
          <Input
            id={`${id}-folder`}
            value={value.cwd}
            onChange={(e) => set({ cwd: e.target.value })}
            readOnly={folderLocked !== undefined}
            spellCheck={false}
            autoComplete="off"
            aria-describedby={folderLocked !== undefined ? `${id}-folder-hint` : undefined}
            className={cn(FIELD, "font-mono text-xs md:text-xs", folderLocked !== undefined && "text-dp-text-2")}
          />
          {folderLocked === undefined && (
            <Hint label={t.browse}>
              <Button type="button" variant="outline" size="icon" aria-label={t.browse} onClick={() => void browse()} className="border-dp-line bg-dp-field text-dp-text-2 hover:border-dp-line-strong hover:bg-dp-field hover:text-dp-text">
                <FolderOpen />
              </Button>
            </Hint>
          )}
        </div>
        {folderLocked !== undefined && (
          <p id={`${id}-folder-hint`} className={note}>
            {folderLocked}
          </p>
        )}
      </div>
      <div className="grid gap-1">
        <label htmlFor={`${id}-shell`} className={label}>
          {t.shell}
        </label>
        <Select value={value.shell} onValueChange={(shell) => set({ shell: shell as ShellKind })}>
          <SelectTrigger id={`${id}-shell`} className={cn(FIELD, "w-full pr-2")}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {shells.map((shell) => (
              <SelectItem key={shell} value={shell}>
                {SHELL_LABELS[shell]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="grid gap-1">
        <label htmlFor={`${id}-title`} className={label}>
          {t.titleField}
        </label>
        <Input id={`${id}-title`} value={value.title} onChange={(e) => set({ title: e.target.value })} placeholder={t.automatic} autoComplete="off" className={FIELD} />
      </div>
      {showRemote && (
        <div className={cn(onBack && "px-2")}>
          <SwitchRow
            label={t.remote}
            note={t.remoteNote}
            checked={value.remoteControl === true}
            onCheckedChange={(on) => onChange(on ? { ...value, remoteControl: true } : withoutRemote(value))}
            data-launch-remote=""
          />
        </div>
      )}
      {footer}
    </div>
  );
}
