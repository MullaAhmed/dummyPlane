/**
 * What xterm sends on its own, answering what its program or ConPTY asked (one or more in a row): a cursor position,
 * device attributes, a status, a mode, a window size, keyboard flags, focus in and out, an OSC colour, a DCS reply. No
 * key the user presses reads so, but for Ctrl+F3, encoded as a cursor report: sent at once, as before.
 */
const REPORTS =
  /^(?:\x1b\[\??\d+;\d+R|\x1b\[[?>=]?[\d;]*c|\x1b\[\d*n|\x1b\[\??[\d;]*\$y|\x1b\[[\d;]*t|\x1b\[\?[\d;]*u|\x1b\[[IO]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1bP[^\x1b]*\x1b\\)+$/;

/** Whether `data` from xterm's onData is its own answer to a query, not the user's input. */
export function isTerminalReport(data: string): boolean {
  return REPORTS.test(data);
}
