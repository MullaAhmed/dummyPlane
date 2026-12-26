/**
 * What draws agents' outputs inside the Chat view's page: the app's own parts (OpenUI's kit, `@/openui`), built by the app's own
 * tools into a script of its own (`t3/outputs.vite.config.ts`) that the page loads with the first output it has to show, never
 * before (its stylesheet first). That sheet reaches nothing but what stands in `.dp-outputs` (`t3/scope-css.mjs`): the chat page keeps its look, and ours ours.
 */
import "./jitless";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { readThemeChoice, themeStore } from "@/app/theme";
import { HINT_DELAY_MS, TooltipProvider } from "@/components/ui/tooltip";
import { setPortalHost } from "@/components/ui/portalHost";
import { loadKit } from "@/openui/GeneratedText";
import { markSent } from "@/openui/sent";
import { dropDoors, setDoors } from "./doors";
import { OutputBlock } from "./OutputBlock";
import type { OutputDoors, OutputLook, OutputView } from "./shown";
import "./page.css";

// This script is loaded for an output, so the kit comes with it: the first is drawn at once, with no wait inside its block. Not a
// static import: the bundle would then run the kit before `./jitless`, and zod would try the eval the page's policy refuses.
// The page waits for this before it draws (t3/bridge.ts); not awaited here, or the build makes a file of each of the kit's 1,600 icons.
// If it fails, an output asks again, and shows its text.
export const ready: Promise<unknown> = loadKit().catch((error: unknown) => console.warn("the kit was not loaded", error));

/** Hints and an image shown large open here, at the end of the page, over the page's. */
const over = document.createElement("div");
over.className = "dp-outputs";
over.dataset.dpOver = "";
document.body.append(over);
setPortalHost(over);
(globalThis as { __dpOver?: HTMLElement }).__dpOver = over;

const roots = new Set<HTMLElement>([over]);
let look: OutputLook = { palette: "expressive", scheme: "dark", vars: {} };
function wear(element: HTMLElement) {
  element.dataset.palette = look.palette;
  element.dataset.theme = look.scheme;
  element.style.colorScheme = look.scheme;
  for (const name of [...element.style]) if (name.startsWith("--dp-") && !(name in look.vars)) element.style.removeProperty(name);
  for (const [name, value] of Object.entries(look.vars)) element.style.setProperty(name, value);
}

/** The app's palette, and what the person changed of it. */
export function setLook(next: OutputLook) {
  look = next;
  roots.forEach(wear);
  themeStore.setState({ choice: readThemeChoice(next.palette) });
}

/** Draws an output in `host`, until `end`. */
export function draw(host: HTMLElement, first: OutputView, doors: OutputDoors) {
  host.classList.add("dp-outputs");
  roots.add(host);
  wear(host);
  setDoors(first.id, doors);
  const root = createRoot(host);
  const show = (view: OutputView) => {
    if (view.state && !("gone" in view.state)) markSent(view.id, ...view.state.sent);
    root.render(
      <StrictMode>
        <TooltipProvider delayDuration={HINT_DELAY_MS}>
          <OutputBlock view={view} doors={doors} />
        </TooltipProvider>
      </StrictMode>,
    );
  };
  // Drawn at once: the placeholder gives its place without a frame between.
  flushSync(() => show(first));
  return {
    show,
    end() {
      roots.delete(host);
      dropDoors(first.id);
      root.unmount();
    },
  };
}
