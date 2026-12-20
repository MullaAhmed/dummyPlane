import type { Plugin } from "vite";

/** The bundle's code with the laser pointer at rest while nobody shares the canvas (see excalidraw-idle-frames.mjs). */
export function restLaser(code: string, id: string): string;

/** The rewrite as a Vite and Rolldown plugin. */
export function excalidrawIdleFrames(): Plugin;
