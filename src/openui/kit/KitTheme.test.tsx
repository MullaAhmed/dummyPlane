// @vitest-environment happy-dom
import { useTheme } from "@openuidev/react-ui/ThemeProvider";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import { DEFAULT_THEME, themeStore } from "@/app/theme";
import { KitTheme } from "./KitTheme";
import { CHART_COLOURS } from "./theme";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mounted: (() => void)[] = [];
afterEach(() => {
  mounted.splice(0).forEach((unmount) => unmount());
  themeStore.setState({ choice: DEFAULT_THEME });
});

/** What the kit's components read from their provider: the mode and the chart palette. */
let seen: { mode: string; bar: unknown } = { mode: "", bar: null };
function Probe() {
  const { mode, theme } = useTheme();
  seen = { mode, bar: (theme as { barChartPalette?: unknown }).barChartPalette };
  return null;
}

async function show(compact?: boolean) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () =>
    root.render(
      <KitTheme compact={compact}>
        <Probe />
      </KitTheme>,
    ),
  );
  mounted.push(() => {
    act(() => root.unmount());
    host.remove();
  });
}

/** The CSS the provider wrote: its variables, on the selector it was given. */
const written = () => [...document.querySelectorAll("style[data-openui-theme]")].map((style) => style.textContent ?? "").join("\n");

describe("KitTheme", () => {
  it("writes the kit's variables on [data-openui], as the palette's tokens", async () => {
    await show();
    const css = written();
    expect(css).toMatch(/\[data-openui\],/);
    expect(css).toContain("--openui-text-neutral-primary: var(--dp-text);");
    expect(css).toContain("--openui-text-body-default: 400 13px/1.5 var(--font-sans);");
    expect(css).toContain("--openui-shadow-m: none;");
  });

  it("gives a compact surface a theme of its own on the more specific selector, sizes one step down", async () => {
    await show(true);
    const css = written();
    expect(css).toMatch(/\[data-openui\]\[data-compact\],/);
    expect(css).toContain("--openui-text-body-default: 400 12px/1.5 var(--font-sans);");
    expect(css).toContain("--openui-space-m: 9px;");
  });

  it("follows the palette: light for calm, dark for the others (glass too), and the charts' colours with it", async () => {
    await show();
    expect(seen.mode).toBe("dark");
    expect(seen.bar).toEqual([...CHART_COLOURS.expressive]);
    await act(async () => themeStore.setState({ choice: "calm" }));
    expect(seen.mode).toBe("light");
    expect(seen.bar).toEqual([...CHART_COLOURS.calm]);
    await act(async () => themeStore.setState({ choice: "glass" }));
    expect(seen.mode).toBe("dark");
    expect(seen.bar).toEqual([...CHART_COLOURS.glass]);
  });
});
