import { AppearanceSection } from "./AppearanceSection";
import { BackgroundSection } from "./BackgroundSection";
import { TextSection } from "./TextSection";

/**
 * Themes: the palette, one of two (a theme is colours only), the colour of its text, then what every palette shares: the background behind the
 * canvas (plain by default, a built-in picture or the user's own) and the glass of the panes.
 */
export function ThemesSection() {
  return (
    <>
      <AppearanceSection />
      <TextSection />
      <BackgroundSection />
    </>
  );
}
