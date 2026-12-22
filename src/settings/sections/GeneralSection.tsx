import { AlertsSection } from "./AlertsSection";
import { CanvasSection } from "./CanvasSection";
import { EngineGroup } from "./EngineGroup";
import { HelpSection } from "./HelpSection";
import { LinksGroup } from "./LinksGroup";
import { UpdatesSection } from "./UpdatesSection";

/**
 * General: what is the app's own and fits in a few rows each, one group apiece: the alerts, the canvas's layout, the
 * updates and the app's version, help, and the chat engine. They were five sections of two to four rows on a page each (the Settings
 * audit of 2026-12-11, NAV-03): together they fill one. The theme has its own section since (Themes): its palettes and
 * the Glass palette's background.
 */
export function GeneralSection() {
  return (
    <>
      <AlertsSection />
      <CanvasSection />
      <UpdatesSection />
      <HelpSection />
      <EngineGroup />
      <LinksGroup />
    </>
  );
}
