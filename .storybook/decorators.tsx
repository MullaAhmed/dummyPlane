import { useLayoutEffect, type ReactNode } from "react";
import type { Decorator } from "@storybook/react-vite";
import { DEFAULT_GROUND_SETTINGS, groundStore, type GroundId } from "@/app/ground";
import { readThemeChoice, themeStore } from "@/app/theme";
import { DotGridBackground } from "@/canvas/overlay/DotGrid";
import { DOT_STEP } from "@/canvas/overlay/grid";
import { HINT_DELAY_MS, TooltipProvider } from "@/components/ui/tooltip";
import { AppToaster } from "@/shell/AppToaster";

/**
 * The palette and the background of the toolbar, set as the app sets them: through its stores, which write
 * `data-palette`, `data-theme`, `color-scheme`, `data-ground` and the ground's Dim and Blur on <html> (src/app/theme.ts,
 * src/app/ground.ts). Components that read the palette (`usePalette`, `useTheme`) read it too.
 */
export function applyLook(globals: Record<string, unknown>) {
  const choice = readThemeChoice(globals.palette);
  if (themeStore.getState().choice !== choice) themeStore.setState({ choice });
  const id = (globals.ground as GroundId | undefined) ?? DEFAULT_GROUND_SETTINGS.id;
  if (groundStore.getState().settings.id !== id) groundStore.setState({ settings: { ...DEFAULT_GROUND_SETTINGS, id } });
}

function Look({ globals, children }: { globals: Record<string, unknown>; children: ReactNode }) {
  // Before each story the look is set (preview.tsx `beforeEach`); here, when the toolbar changes it on screen.
  useLayoutEffect(() => applyLook(globals), [globals.palette, globals.ground]);
  return children;
}

/** `parameters.ground`: what the story stands on. */
export type Ground = "canvas" | "plain" | "none";

/**
 * The ground of the app around the story: `canvas` (the default) the canvas colour and its dots, as the project view
 * draws it, and the background's picture when one is chosen; `plain` the same without the dots; `none` nothing (the story brings its
 * own, a full screen). `parameters.pad` is the room around the story, 24 px unless set (0 for full bleed).
 */
function StoryGround({ ground, pad, children }: { ground: Ground; pad: number; children: ReactNode }) {
  if (ground === "none") return children;
  return (
    <div className="dp-ambient relative min-h-screen w-full">
      {ground === "canvas" && <DotGridBackground step={DOT_STEP} x={0} y={0} />}
      <div className="relative" style={{ padding: pad }}>
        {children}
      </div>
    </div>
  );
}

/** What App.tsx wraps the app in: the hints' provider and the toasts' stack. */
export const withApp: Decorator = (Story, context) => (
  <Look globals={context.globals}>
    <TooltipProvider delayDuration={HINT_DELAY_MS}>
      <StoryGround ground={(context.parameters.ground as Ground | undefined) ?? "canvas"} pad={(context.parameters.pad as number | undefined) ?? 24}>
        <Story />
      </StoryGround>
      <AppToaster />
    </TooltipProvider>
  </Look>
);
