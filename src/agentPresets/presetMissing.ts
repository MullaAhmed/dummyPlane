import { useEffect, useState } from "react";
import { presetFingerprint } from "./fingerprint";
import { presetLaunchOf, presetMissing } from "./ipc";
import type { AgentPreset, PresetMissing } from "./types";

/**
 * What a launch of `preset` in `cwd` (the folder a click on it would start in, the default account) would go without,
 * read again when the preset or the folder changes: the launch's own reckoning (`presetMissing`, Rust's
 * `presets::for_claude`), the one source of why (not approved, a plugin's setting, a command not on the PATH).
 * Null until it answers, and when it cannot be read: the lists then say only what they can see is not installed.
 */
export function usePresetMissing(cwd: string, preset: AgentPreset | undefined): PresetMissing[] | null {
  const key = preset && cwd ? `${cwd}\n${preset.id}\n${presetFingerprint(preset)}` : null;
  const [result, setResult] = useState<{ key: string; missing: PresetMissing[] | null } | null>(null);
  useEffect(() => {
    if (!key || !preset) return;
    let live = true;
    presetMissing(cwd, undefined, presetLaunchOf(preset)).then(
      (missing) => live && setResult({ key, missing }),
      (error: unknown) => {
        console.warn("preset missing not read", error);
        if (live) setResult({ key, missing: null });
      },
    );
    return () => {
      live = false;
    };
    // The key holds what the read depends on: the preset object changes at every save, its fingerprint only when its launch does.
  }, [key]);
  return result?.key === key ? result.missing : null;
}
