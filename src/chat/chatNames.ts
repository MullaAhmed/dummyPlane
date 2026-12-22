import { chatChanges } from "@/engine/manage/live";
import { nodesStore, terminalOf, type NodeRecord } from "@/store/nodes";

/**
 * A chat has one name, its card's: the agent's. A card renamed, whatever renamed it (its head, the palette, the Edit
 * panel, the chat list, an agent's tool), renames its chat's thread in the engine too, so that the engine's list, its
 * searches and the chat view say the same. A thread not launched yet takes the name at its launch
 * (`@/engine/chatSession`). Names as the app found them are left as they are: only a rename is sent. Returns the stop.
 */
export function installChatNames(): () => void {
  const names = new Map<string, string>();
  let seen: Readonly<Record<string, NodeRecord>> | null = null;
  const look = () => {
    const { nodes } = nodesStore.getState();
    if (nodes === seen) return;
    seen = nodes;
    for (const [nodeId, record] of Object.entries(nodes)) {
      const payload = terminalOf(record);
      if (!payload?.engine) continue;
      const was = names.get(nodeId);
      const name = payload.name.trim();
      names.set(nodeId, name);
      if (was === undefined || was === name || name === "") continue;
      const { threadId } = payload.engine;
      // Unknown to the engine (not launched), or already so named (renamed from the list): nothing to send.
      const chat = chatChanges.view()[threadId];
      if (!chat || chat.title === name) continue;
      chatChanges.change([threadId], { type: "rename", title: name }).then(
        ({ refused }) => refused.length > 0 && console.warn("the chat's thread keeps its title", refused[0].words),
        (error: unknown) => console.warn("the chat's thread keeps its title", error),
      );
    }
  };
  look();
  return nodesStore.subscribe(look);
}
