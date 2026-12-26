import { useMessages } from "@/i18n";
import { KIT_FOOT } from "@/libraryPage/kitParts";
import { SETTING_HINT } from "@/settings/parts";
import { openLibrary } from "@/libraryPage/libraryPageStore";
import { useProjects } from "@/store/projects";
import { pluginsMessages } from "./messages";

const LINK = "rounded-sm text-dp-accent-ink underline underline-offset-2 hover:text-dp-text focus-visible:ring-2 focus-visible:ring-dp-accent/70 focus-visible:outline-none";

/** Under the plugins' page: where a tool for one kind of agent is added. Both pages are a project's: none open, no line. */
export function McpServerLine() {
  const t = useMessages(pluginsMessages).mcpServer;
  const inProject = useProjects((s) => s.view === "project" && s.activeId !== null);
  if (!inProject) return null;
  return (
    <p data-mcp-server-line className={`${KIT_FOOT} ${SETTING_HINT}`}>
      {t.lead}{" "}
      <button type="button" data-to="agent-presets" onClick={() => openLibrary("presets")} className={LINK}>
        {t.presets}
      </button>
      ; {t.share}{" "}
      <button type="button" data-to="library" onClick={() => openLibrary("shared")} className={LINK}>
        {t.library}
      </button>
    </p>
  );
}
