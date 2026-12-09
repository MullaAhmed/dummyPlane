import { invoke } from "@tauri-apps/api/core";

/** Whether the `dummyplane` extension is in Gemini's extensions folder (read only). */
export const geminiExtensionLinked = (): Promise<boolean> => invoke("gemini_extension_linked");

/**
 * Links the extension into Gemini (`gemini extensions link`): only after the person said yes. Gemini does the writing in
 * its own folder; dummyPlane makes the extension's folder and runs the command.
 */
export const linkGeminiExtension = (): Promise<void> => invoke("gemini_link_extension");
