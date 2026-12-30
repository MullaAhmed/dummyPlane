import { useTerminalGround } from "@/app/ground";
import { usePalette } from "@/app/theme";
import { cn } from "@/lib/utils";
import { terminalLookFor } from "@/nodes/terminal/terminalTheme";

/**
 * What stands on a terminal's ground in place of its screen: it waits, it ended. In the terminal's own ink, as its text is:
 * its ground is dark in every palette, and the app's ink is dark in the light one.
 */
export function TerminalNote({ text, className, role }: { text: string; className?: string; role?: "status" }) {
  const { theme } = terminalLookFor(usePalette(), useTerminalGround());
  return (
    <p role={role} data-terminal-note="" className={cn("pointer-events-none absolute inset-0 grid place-items-center text-center text-(length:--text-ui)", className)} style={{ color: theme.foreground }}>
      {text}
    </p>
  );
}
