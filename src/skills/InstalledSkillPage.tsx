import type { ReactNode } from "react";
import { ScrollText } from "lucide-react";
import { InPresets } from "@/agentPresets/AddToPreset";
import { Tag } from "@/components/Tag";
import { Button } from "@/components/ui/button";
import type { ExtensionItem } from "@/ipc/claudeExtensions";
import { useMessages } from "@/i18n";
import { KIT_COLUMN, KIT_DETAIL, KIT_SCROLL, KitHead } from "@/libraryPage/kitParts";
import { showPlugin } from "@/plugins/pluginsStore";
import { DetailPart, SETTING_HINT } from "@/settings/parts";
import { skillsMessages } from "./messages";

/** A skill this PC has, outside the project's folders: what it is for and where it comes from. It is read here, never changed. */
export function InstalledSkillPage({ projectId, skill, others }: { projectId: string; skill: ExtensionItem; /** Its other copies, folded at the foot. */ others?: ReactNode }) {
  const t = useMessages(skillsMessages);
  const plugin = skill.plugin;
  return (
    <section aria-label={skill.name} data-installed-skill={skill.id} className={KIT_DETAIL}>
      <div className={KIT_SCROLL}>
        <div className={KIT_COLUMN}>
          <KitHead icon={ScrollText} name={skill.name} tags={<Tag>{sourceWord(skill, t)}</Tag>} line={skill.description || t.noDescription} />
          <DetailPart label={t.from}>
            <p className="text-(length:--text-ui) leading-5 text-dp-text">{plugin ? t.withPlugin(plugin.split("@")[0]) : skill.source === "synced" ? t.fromAccount : t.fromUser}</p>
            {plugin && (
              <Button type="button" variant="outline" size="sm" data-open-plugin={plugin} onClick={() => showPlugin(plugin, plugin.split("@")[0])} className="w-fit">
                {t.openPlugin}
              </Button>
            )}
          </DetailPart>
          {plugin ? (
            // It follows its plugin: a preset takes the plugin, never the skill alone.
            <p className={`${SETTING_HINT} border-t border-dp-line pt-4.5`}>{t.followsPlugin}</p>
          ) : (
            <InPresets projectId={projectId} kind="skills" name={skill.name} ids={[skill.id]} />
          )}
          {others}
        </div>
      </div>
    </section>
  );
}

export const sourceWord = (skill: ExtensionItem, t: typeof skillsMessages): string => (skill.plugin ? t.sources.plugin : skill.source === "synced" ? t.sources.account : t.sources.user);
