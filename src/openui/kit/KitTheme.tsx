import { ThemeProvider } from "@openuidev/react-ui/ThemeProvider";
import { useMemo, type ReactNode } from "react";
import { PALETTES, usePalette } from "@/app/theme";
import "./kit.css";
import { kitTheme } from "./theme";

/**
 * The kit's ThemeProvider, fed with the app's palette (`./theme.ts`). It writes
 * the kit's `--openui-*` variables on the element that carries `data-openui`
 * (the output's own wrapper), which hold `var(--dp-*)` values: a palette switch
 * reaches an open output through the cascade; only the charts, whose colours
 * are hex, are written again. The mode follows the palette's scheme.
 *
 * A compact surface (the mission panel, the edit panel, a sub-agent's answer)
 * takes a second theme, `[data-openui][data-compact]`: its selector is more
 * specific than `[data-openui]`, so it wins where both exist, and the kit's
 * variables are written in an unlayered style tag, so a compact rule inside a
 * layer of `kit.css` could never beat them.
 */
export function KitTheme({ children, compact = false }: { children: ReactNode; compact?: boolean }) {
  const palette = usePalette();
  const theme = useMemo(() => kitTheme(palette, compact ? "compact" : "normal"), [palette, compact]);
  return (
    <ThemeProvider mode={PALETTES[palette].scheme === "dark" ? "dark" : "light"} cssSelector={compact ? "[data-openui][data-compact]" : "[data-openui]"} lightTheme={theme} darkTheme={theme}>
      {children}
    </ThemeProvider>
  );
}
