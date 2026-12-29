import { AlertsSection } from "./AlertsSection";
import { CanvasSection } from "./CanvasSection";
import { ClockGroup } from "./ClockGroup";
import { HelpSection } from "./HelpSection";
import { KeepRunningGroup } from "./KeepRunningGroup";
import { UpdatesSection } from "./UpdatesSection";

/**
 * General: what is the app's own and fits in a few rows each, one group apiece: what closing does, the alerts, the
 * canvas's layout, the clock, the updates and the app's version, and help. They were five sections of two to four rows on a page each (the Settings
 * audit of 2026-12-11, NAV-03): together they fill one. The theme has its own section since (Themes): its palettes and
 * the Glass palette's background.
 */
export function GeneralSection() {
  return (
    <>
      <KeepRunningGroup />
      <AlertsSection />
      <CanvasSection />
      <ClockGroup />
      <UpdatesSection />
      <HelpSection />
    </>
  );
}
