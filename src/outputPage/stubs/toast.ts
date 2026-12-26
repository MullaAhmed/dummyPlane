/** `sonner` in the Chat view's page, which has no notices of ours: the word beside the pointer, as for text copied there. */
import { showCopied } from "@/lib/selectCopy";

const at = { x: 0, y: 0 };
if (typeof window !== "undefined") window.addEventListener("pointerdown", ({ clientX, clientY }) => Object.assign(at, { x: clientX, y: clientY }), true);
const say = (title: unknown) => {
  if (typeof title === "string") showCopied(document, at.x, at.y, title);
  return 0;
};
export const toast = Object.assign(say, { success: say, error: say, warning: say, info: say, message: say, dismiss: () => 0 });
export type ExternalToast = Record<string, unknown>;
