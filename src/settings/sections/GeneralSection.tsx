import { AlertsSection } from "./AlertsSection";
import { AppearanceSection } from "./AppearanceSection";
import { CanvasSection } from "./CanvasSection";
import { HelpSection } from "./HelpSection";
import { UpdatesSection } from "./UpdatesSection";

/**
 * General: what is the app's own and fits in a few rows each, one group apiece: the theme, the alerts, the canvas's
 * layout, the updates and the app's version, and help. They were five sections of two to four rows on a page each
 * (the Settings audit of 2026-12-11, NAV-03): together they fill one.
 */
export function GeneralSection() {
  return (
    <>
      <AppearanceSection />
      <AlertsSection />
      <CanvasSection />
      <UpdatesSection />
      <HelpSection />
    </>
  );
}
