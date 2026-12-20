import type { ThemeChoice } from "@/app/theme";

export type TextSwatchId = "charcoal" | "navy" | "plum" | "teal" | "walnut" | "white" | "cream" | "amber" | "mint" | "sky" | "lavender" | "rose";
/** A colour offered for a text: its id names it in the settings' messages. */
export interface TextSwatch {
  id: TextSwatchId;
  color: string;
}

/*
 * The colours Settings > Themes > Text offers beside the theme's own: dark inks for calm's light panes, pale ones for
 * the dark ground of expressive and of every terminal. Each stands as chosen at the glass's defaults, plain or over a
 * picture (textInk.test.ts), and none is a status's hue at its strength.
 */
export const APP_TEXT_SWATCHES: Record<ThemeChoice, readonly TextSwatch[]> = {
  calm: [
    { id: "charcoal", color: "#1F1E1D" },
    { id: "navy", color: "#1E3A5F" },
    { id: "teal", color: "#14444F" },
    { id: "plum", color: "#5A2A4A" },
    { id: "walnut", color: "#4A2F1E" },
  ],
  expressive: [
    { id: "cream", color: "#F1E4C6" },
    { id: "mint", color: "#C4E3CF" },
    { id: "sky", color: "#BFD9F7" },
    { id: "lavender", color: "#DACFF6" },
    { id: "rose", color: "#F3C9CF" },
  ],
};

export const TERMINAL_TEXT_SWATCHES: Record<ThemeChoice, readonly TextSwatch[]> = {
  calm: [
    { id: "white", color: "#FFFFFF" },
    { id: "amber", color: "#F5CF8A" },
    { id: "mint", color: "#B5E3BE" },
    { id: "sky", color: "#BFD9F7" },
    { id: "rose", color: "#F3C9CF" },
  ],
  expressive: [
    { id: "cream", color: "#F1E4C6" },
    { id: "amber", color: "#F5CF8A" },
    { id: "mint", color: "#B5E3BE" },
    { id: "sky", color: "#BFD9F7" },
    { id: "rose", color: "#F3C9CF" },
  ],
};
