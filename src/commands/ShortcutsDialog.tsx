import { Dialog, DialogBody, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useMessages } from "@/i18n";
import { labelOf, sectionOf, type Command } from "./command";
import { commandsMessages } from "./messages";
import { COMMANDS, commandContext } from "./registry";
import { ShortcutsChatKeys } from "./ShortcutsChatKeys";
import { closeShortcutsWindow, useShortcutsWindow } from "./shortcutsWindow";

/** Every command that has a key, by its section, in the catalog's order: nothing is listed by hand, so none goes stale. */
function withKeys(commands: readonly Command[]) {
  const context = commandContext();
  const sections = new Map<string, Command[]>();
  for (const command of commands) {
    if (!command.shortcut && !command.keys) continue;
    const section = sectionOf(command, context);
    sections.set(section, [...(sections.get(section) ?? []), command]);
  }
  return { context, sections: [...sections] };
}

function List() {
  const t = useMessages(commandsMessages).shortcutsWindow;
  const { context, sections } = withKeys(COMMANDS);
  return (
    <DialogBody className="grid gap-4">
      {sections.map(([section, commands]) => (
        <section key={section} aria-label={section}>
          <h3 className="dp-label mb-1">{section}</h3>
          <ul>
            {commands.map((command) => (
              <li key={command.id} data-shortcut={command.id} className="flex min-h-7 items-center justify-between gap-4 text-(length:--text-ui) text-dp-text">
                {/* Its label says the one of the two it does now: here it is both. */}
                <span className="min-w-0">{command.id === "app.settings" ? t.settings : labelOf(command, context)}</span>
                <kbd className="shrink-0 font-mono text-xs text-dp-text-2">{command.shortcut ?? command.keys}</kbd>
              </li>
            ))}
          </ul>
        </section>
      ))}
      {/* The Chat view's own, which the person can change. */}
      <ShortcutsChatKeys />
    </DialogBody>
  );
}

/** "Keyboard shortcuts", opened by `showShortcutsWindow`. */
export function ShortcutsDialog() {
  const t = useMessages(commandsMessages).shortcutsWindow;
  const open = useShortcutsWindow((s) => s.open);
  const instant = useShortcutsWindow((s) => s.instant);
  return (
    <Dialog open={open} onOpenChange={(next) => !next && closeShortcutsWindow()}>
      <DialogContent
        instant={instant}
        className="sm:max-w-lg"
        // A list to read, with nothing to press: the dialog takes the keyboard, not its cross, which wore the focus ring.
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          (event.currentTarget as HTMLElement).focus();
        }}
      >
        <DialogHeader>
          <DialogTitle>{t.title}</DialogTitle>
          <DialogDescription>{t.description}</DialogDescription>
        </DialogHeader>
        {open && <List />}
      </DialogContent>
    </Dialog>
  );
}
