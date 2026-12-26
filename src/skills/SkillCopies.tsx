import { Button } from "@/components/ui/button";
import type { ExtensionItem } from "@/ipc/claudeExtensions";
import { useMessages } from "@/i18n";
import { KitFold } from "@/libraryPage/kitParts";
import { SETTING_HINT } from "@/settings/parts";
import { SKILL_FOLDERS, SKILL_SOURCES, type ProjectSkill } from "@/skills/types";
import { skillsMessages } from "./messages";
import { waitOf, type SkillWait } from "./waiting";

/** A skill as one folder keeps it: one of the project's, or this PC's own. */
export type SkillCopy = { name: string; description: string } & ({ in: "project"; skill: ProjectSkill } | { in: "pc"; skill: ExtensionItem });

/**
 * The skills by name, the copies of one together: the project's own first, then its other folders', in the order the list
 * has them, then this PC's. A plugin's skills are their plugin's, never a copy of another.
 */
export function joinCopies(project: readonly ProjectSkill[], pc: readonly ExtensionItem[]): SkillCopy[][] {
  const byName = new Map<string, SkillCopy[]>();
  const put = (copy: SkillCopy) => {
    const name = copy.name.toLowerCase();
    byName.set(name, [...(byName.get(name) ?? []), copy]);
  };
  for (const source of SKILL_SOURCES) for (const skill of project) if (skill.source === source) put({ name: skill.name, description: skill.description, in: "project", skill });
  for (const skill of pc) if (!skill.plugin) put({ name: skill.name, description: skill.description ?? "", in: "pc", skill });
  return [...byName.values()];
}

/** "Advanced", at the foot of a skill's page: where else it is kept, each copy to open. Open by itself while one waits for the user. */
export function SkillCopies({ copies, waits, onOpen }: { copies: readonly SkillCopy[]; waits: readonly SkillWait[]; onOpen: (copy: SkillCopy) => void }) {
  const t = useMessages(skillsMessages);
  if (copies.length === 0) return null;
  const waiting = (copy: SkillCopy) => copy.in === "project" && waitOf(waits, copy.skill.source, copy.name) !== undefined;
  const held = copies.some(waiting);
  return (
    // Drawn anew once the waits are read: it opens for them.
    <KitFold key={String(held)} label={t.advanced} open={held} data-skill-copies="">
      <p className={SETTING_HINT}>{t.copies}. {t.copiesHint}</p>
      <ul className="flex flex-col divide-y divide-dp-line pt-2">
        {copies.map((copy) => {
          const folder = copy.in === "project" ? SKILL_FOLDERS[copy.skill.source] : copy.skill.source === "synced" ? t.yourAccount : t.yourFolder;
          return (
            <li key={copy.in === "project" ? copy.skill.source : copy.skill.id} data-skill-copy-in={copy.in === "project" ? copy.skill.source : "pc"} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2.5">
              <span className="flex min-w-0 flex-col">
                <span className={copy.in === "project" ? "font-mono text-xs leading-5 text-dp-text" : "text-(length:--text-ui) leading-5 text-dp-text"}>{folder}</span>
                {waiting(copy) && <span className="text-xs text-dp-wait">{t.copyWaits}</span>}
              </span>
              <Button type="button" variant="outline" size="sm" aria-label={t.openCopy(folder)} onClick={() => onOpen(copy)}>
                {t.openCopyShort}
              </Button>
            </li>
          );
        })}
      </ul>
    </KitFold>
  );
}
