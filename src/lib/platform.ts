/** Whether the app runs on Windows, as its web view says. */
export function isWindows(): boolean {
  return typeof navigator !== "undefined" && /windows/i.test(navigator.userAgent);
}
