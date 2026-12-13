import { useEffect, useState } from "react";
import { ExternalLink } from "lucide-react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { useMessages } from "@/i18n";
import { npmAvailable, refreshPath, type AgentId } from "@/ipc/pty";
import { Button } from "@/components/ui/button";
import { AccentButton } from "@/shell/buttons";
import { SHELL_LABELS } from "@/nodes/terminal/launch";
import { AGENTS } from "./catalog";
import { AGENT_INSTALLS } from "./installCommands";
import { agentsMessages } from "./messages";
import { LINK, MenuBack, NOTE, PROBLEM } from "./menuRows";

const NODE_DOWNLOAD = "https://nodejs.org/en/download";

/** The whole command, read before the click that runs it. */
export function InstallPrompt({ agent, onBack, onRun }: { agent: AgentId; onBack: () => void; onRun: () => void }) {
  const t = useMessages(agentsMessages).install;
  const install = AGENT_INSTALLS[agent];
  const needsNode = install?.needsNode ?? false;
  const [npmMissing, setNpmMissing] = useState(false);

  // PATH is read again first: Node.js may just have been installed. A failed look proves nothing and blocks nothing.
  const lookForNpm = () =>
    refreshPath()
      .then(npmAvailable)
      .then(
        (found) => setNpmMissing(!found),
        () => setNpmMissing(false),
      );

  useEffect(() => {
    if (needsNode) void lookForNpm();
  }, [needsNode]);

  if (!install) return null;
  return (
    <div data-install-prompt={agent} className="grid gap-2">
      <MenuBack onClick={onBack}>{t.installAgent(AGENTS[agent].label)}</MenuBack>
      {/* Its words on the text column; the command in the one field look, the run button the width of the rows. */}
      <p className="dp-label px-2">{t.runsIn(SHELL_LABELS[install.shell])}</p>
      <code className="block rounded-md border border-dp-line bg-dp-field px-2 py-1.5 font-mono text-xs leading-4 break-all text-dp-text">{install.command}</code>
      {needsNode && !npmMissing && <p className={NOTE}>{t.needsNode}</p>}
      {npmMissing && (
        <div className="grid justify-items-start gap-1">
          <p className={PROBLEM}>{t.npmMissing}</p>
          <Button type="button" variant="link" data-link onClick={() => void openUrl(NODE_DOWNLOAD)} className={`${LINK} mx-2`}>
            {t.getNode} <ExternalLink className="size-3.5" />
          </Button>
          <Button type="button" variant="link" onClick={() => void lookForNpm()} className={`${LINK} mx-2`}>
            {t.recheck}
          </Button>
        </div>
      )}
      <Button type="button" variant="link" data-link onClick={() => void openUrl(install.docs)} className={`${LINK} mx-2`}>
        {t.officialPage} <ExternalLink className="size-3.5" />
      </Button>
      <AccentButton onClick={onRun} disabled={npmMissing} className="mt-1">
        {t.run}
      </AccentButton>
    </div>
  );
}
