import { toast } from "sonner";
import { useModelRouter } from "@/app/modelRouterSetting";
import { Button } from "@/components/ui/button";
import { useMessages } from "@/i18n";
import { followRouter, routerInert, setRouter } from "@/mission/routerState";
import { missionOf } from "@/mission/store";
import { nodesStore, terminalOf, useNodes, type NodesState } from "@/store/nodes";
import { settingsMessages } from "../messages";
import { SettingRow } from "../parts";

/** The terminals and Fleets on the canvas whose own router switch says other than Settings (`@/mission/routerState`). */
function apart({ nodes, isClosed }: NodesState, on: boolean): string[] {
  return Object.keys(nodes).filter((id) => {
    if (isClosed(id)) return false;
    const terminal = terminalOf(nodes[id]);
    // A Manager's switch and a shell's can do nothing: not counted.
    const own = terminal ? (routerInert(terminal) ? undefined : terminal.router) : missionOf(nodes[id])?.router;
    return own !== undefined && own !== on;
  });
}

/** Under "Model router": how many do not follow it, and the way to have all follow, with its Undo. Nothing at zero. */
export function RouterFollowRow() {
  const t = useMessages(settingsMessages);
  const on = useModelRouter((s) => s.on);
  const count = useNodes((s) => apart(s, on).length);
  if (count === 0) return null;
  const followAll = () => {
    const ids = apart(nodesStore.getState(), on);
    ids.forEach(followRouter);
    toast.success(t.routerApart.done(ids.length), {
      action: { label: t.routerApart.undo, onClick: () => ids.forEach((id) => setRouter(id, !on)) },
    });
  };
  return (
    <SettingRow
      data-setting="router-apart"
      label={t.routerApart.line(count, !on)}
      labels={false}
      control={() => (
        <Button type="button" variant="outline" size="sm" onClick={followAll}>
          {t.routerApart.follow}
        </Button>
      )}
    />
  );
}
