import { useEffect, useState, type ComponentProps } from "react";
import { DocsContainer } from "@storybook/addon-docs/blocks";
import { GLOBALS_UPDATED } from "storybook/internal/core-events";
import { addons } from "storybook/preview-api";
import { readThemeChoice, themeStore, usePalette } from "@/app/theme";
import { calm, expressive } from "../look";

/** The Docs pages in the toolbar's theme: Storybook's own are white whatever the theme. */
export function ThemedDocs({ children, context }: ComponentProps<typeof DocsContainer>) {
  // A Docs page runs no story of its own, so nothing sets the app's theme but this.
  useState(() => choose(new URLSearchParams(location.search).get("globals")?.match(/palette:(\w+)/)?.[1]));
  const palette = usePalette();
  useEffect(() => {
    const channel = addons.getChannel();
    const changed = ({ globals }: { globals: Record<string, unknown> }) => choose(globals.palette);
    channel.on(GLOBALS_UPDATED, changed);
    return () => channel.off(GLOBALS_UPDATED, changed);
  }, []);
  return (
    <DocsContainer context={context} theme={palette === "calm" ? calm : expressive}>
      {children}
    </DocsContainer>
  );
}

function choose(palette: unknown) {
  if (palette === undefined) return;
  const choice = readThemeChoice(palette);
  if (themeStore.getState().choice !== choice) themeStore.setState({ choice });
}
