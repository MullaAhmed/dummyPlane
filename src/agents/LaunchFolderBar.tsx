import { FolderOpen, GitBranchPlus, Undo2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useMessages } from "@/i18n";
import { Hint } from "@/shell/buttons";
import { agentsMessages } from "./messages";
import { folderName, folderSaveFailed, launchFolderStore, pickFolder, useLaunchFolder } from "./launchFolder";
import { HEADING } from "./menuRows";

/** Recent folders listed in the menu: the store keeps a few more. */
const SHOWN_RECENT = 3;

/** A recent folder: a small quiet chip, one click away. */
const CHIP = "h-6 max-w-full min-w-0 shrink justify-start gap-1 rounded-sm border-dp-line px-2 text-xs font-normal text-dp-text-2 hover:text-dp-text active:scale-100";

/** A path in a hint: whole, wrapped anywhere, in the mono face, under what the control does. */
function PathHint({ path, above }: { path: string; above?: string }) {
  return (
    <span className="flex flex-col">
      {above && <span>{above}</span>}
      <span className={above ? "break-all font-mono text-background/85" : "break-all font-mono"}>{path}</span>
    </span>
  );
}

/**
 * Where the next terminals of the workspace start (the "Launch folder"): its name in one field-like row with
 * Change folder inside it, its full path in the app's hint (on hover, and on Change folder for the keyboard), the recent
 * ones as chips under it, and the way back to the project's own.
 * The choice is the workspace's: it holds until it is changed, and terminals already started stay where they are.
 */
export function LaunchFolderBar({
  compact = false,
  onNewWorktree,
}: {
  /** The group's window: the folder and its button only. */
  compact?: boolean;
  /** A new worktree is a place to start in too: given, Change folder offers it beside the folder picker. */
  onNewWorktree?: () => void;
}) {
  const t = useMessages(agentsMessages).launchFolder;
  const { folder, projectFolder, custom, recent } = useLaunchFolder();
  const change = async () => {
    const picked = await pickFolder(folder);
    if (picked) void launchFolderStore.getState().choose(picked).catch(folderSaveFailed);
  };
  // A function, not a component: the hint and the menu's trigger hand their props and ref to the button itself.
  const changeButton = (onClick?: () => void) => (
    <Button type="button" variant="ghost" size="xs" className="shrink-0 rounded-sm px-2 text-(length:--text-ui) font-normal text-dp-text-2 hover:text-dp-text active:scale-100" onClick={onClick}>
      {t.change}
    </Button>
  );
  const shownRecent = compact ? [] : recent.slice(0, SHOWN_RECENT);

  return (
    // A column of flex, not a grid: a grid item would not shrink below its text, and a long name would widen the popover.
    // Its bottom hairline is the menu's one inner line: what follows is what the menu adds.
    <div className="-mx-1 flex flex-col gap-1 border-b border-dp-line px-1 pb-2" data-launch-folder>
      {/* The heading, and at its right the way back to the project's folder when another one is in force: no line of its own. */}
      <div className="flex h-4 items-center justify-between gap-2 pt-2 box-content">
        <p className={HEADING}>{t.label}</p>
        {custom && (
          <Hint label={<PathHint above={t.backToProject} path={projectFolder} />}>
            <Button
              type="button"
              variant="ghost"
              size="xs"
              onClick={() => void launchFolderStore.getState().useProjectFolder().catch(folderSaveFailed)}
              className="-my-1 shrink-0 rounded-sm px-2 font-normal text-dp-text-2 hover:text-dp-text active:scale-100"
            >
              <Undo2 aria-hidden />
              {t.projectFolder}
            </Button>
          </Hint>
        )}
      </div>
      {/* One field: the folder's name, and Change folder inside it at its right. */}
      <div data-launch-folder-box className="flex h-8 min-w-0 items-center gap-2 rounded-md border border-dp-field-edge bg-dp-field pr-1 pl-2">
        {/* The full path on hover: the name alone is what fits. Change folder says it too, for the keyboard. */}
        <Hint label={<PathHint path={folder} />}>
          <span className="flex min-w-0 flex-1 items-center gap-2">
            <FolderOpen className="size-4 shrink-0 text-dp-text-2" aria-hidden />
            <span data-launch-folder-name className="min-w-0 flex-1 truncate text-(length:--text-ui) font-medium text-dp-text">
              {folderName(folder)}
            </span>
          </span>
        </Hint>
        {onNewWorktree ? (
          <DropdownMenu>
            <Hint label={<PathHint above={t.changeTooltip} path={folder} />}>
              <DropdownMenuTrigger asChild>{changeButton()}</DropdownMenuTrigger>
            </Hint>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={() => void change()}>
                <FolderOpen />
                {t.chooseFolder}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={onNewWorktree}>
                <GitBranchPlus />
                {t.newWorktree}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        ) : (
          <Hint label={<PathHint above={t.changeTooltip} path={folder} />}>{changeButton(() => void change())}</Hint>
        )}
      </div>
      {shownRecent.length > 0 && (
        // Short names share one line; long ones wrap to a second rather than all shorten to a few letters. A name wider than the menu shortens, its path in its hint.
        <div className="flex min-w-0 flex-wrap items-center gap-1">
          <span className="shrink-0 px-2 text-xs text-dp-text-3">{t.recent}</span>
          {shownRecent.map((path) => (
            <Hint key={path} label={<PathHint path={path} />}>
              <Button
                type="button"
                variant="outline"
                size="xs"
                data-recent-folder
                onClick={() => void launchFolderStore.getState().choose(path).catch(folderSaveFailed)}
                className={`${CHIP} bg-transparent`}
              >
                <span className="min-w-0 truncate">{folderName(path)}</span>
              </Button>
            </Hint>
          ))}
        </div>
      )}
    </div>
  );
}
