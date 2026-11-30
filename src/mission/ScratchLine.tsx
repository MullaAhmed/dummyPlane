import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { AGENTS } from "@/agents/catalog";
import { useMessages } from "@/i18n";
import { toastError } from "@/lib/errorToast";
import { cn } from "@/lib/utils";
import { Hint, HintedButton } from "@/shell/buttons";
import { useNodes } from "@/store/nodes";
import { missionMessages } from "./messages";
import type { Mission } from "./mission";
import { teamAgent } from "./teamModel";
import { HINTED_WORD } from "./TaskFacts";

/** A quiet action at the end of a line, as the panel's own (`LINE_ACTION`, MissionPanel.tsx). */
const LINE_ACTION = "-mr-2 font-normal text-dp-text-2 hover:text-dp-text";

/**
 * The scratch folder dummyPlane made at the go-ahead (`Mission.folders.scratch`), outside the repo: its path, and Show,
 * which selects it in the file manager (the opener's reveal, allowed to the app as it is). Its label's hint says who may
 * use it: every Claude session of the mission is started with --add-dir on it, no other CLI's. Nothing on a mission
 * without one (Generic, a type without a scratch folder, before the go-ahead).
 */
export function ScratchLine({ nodeId, mission }: { nodeId: string; mission: Mission }) {
  const t = useMessages(missionMessages).scratch;
  const agent = useNodes(() => teamAgent(nodeId));
  const folder = mission.folders?.scratch;
  if (!folder) return null;
  const show = async () => {
    try {
      await revealItemInDir(folder);
    } catch (error) {
      toastError(t.showFailed, { next: t.showNext, error });
    }
  };
  return (
    <div data-scratch className="flex h-7 items-center gap-2">
      <Hint label={agent === "claude" ? t.grant : t.grantOther(AGENTS[agent].label)} side="bottom">
        <span tabIndex={0} className={cn("shrink-0", HINTED_WORD)}>
          {t.label}
        </span>
      </Hint>
      {/* A path that truncates keeps its whole value in a native title (docs/design-system.md, Hints). */}
      <span className="min-w-0 truncate font-mono text-dp-text-3" title={folder}>
        {folder}
      </span>
      <HintedButton hint={t.showHint} variant="ghost" size="xs" onClick={() => void show()} className={cn("ml-auto", LINE_ACTION)}>
        {t.show}
      </HintedButton>
    </div>
  );
}
