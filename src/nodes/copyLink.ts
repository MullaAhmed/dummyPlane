import { toast } from "sonner";
import { nodeLink, type NodeKind } from "@/canvas/nodeElement";
import { messages } from "@/i18n";
import { toastError } from "@/lib/errorToast";
import { nodesMessages } from "./messages";

/**
 * Puts a node's address on the canvas (`dummyplane://<kind>/<id>`) on the clipboard: pasted to an agent, it reads the
 * node with read_node. Excalidraw's link bar, which showed it, is hidden on nodes (src/theme/excalidraw.css): the
 * headers' "Copy link" and the palette's are where it is copied from.
 */
export function copyNodeLink(kind: NodeKind, id: string): Promise<void> {
  const t = messages(nodesMessages).link;
  return navigator.clipboard.writeText(nodeLink(kind, id)).then(
    () => void toast.success(t.copied, { description: t.copiedNext }),
    (error: unknown) => void toastError(t.failed, { error }),
  );
}
