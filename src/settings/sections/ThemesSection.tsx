import { usePalette } from "@/app/theme";
import { AppearanceSection } from "./AppearanceSection";
import { BackgroundSection } from "./BackgroundSection";

/**
 * Themes: the palette, one of four, and while the Glass palette is on, the picture behind it (its background, Dim and
 * Blur). The background shows only under Glass: the other palettes paint their canvas flat.
 */
export function ThemesSection() {
  const palette = usePalette();
  return (
    <>
      <AppearanceSection />
      {palette === "glass" && <BackgroundSection />}
    </>
  );
}
