import { create } from "storybook/theming/create";

/*
 * Storybook's own look, the app's two themes (src/theme/tokens.css): its sidebar and toolbars (manager.ts, Expressive)
 * and the Docs pages (preview.tsx, the toolbar's theme). Storybook computes shades from these, so they are hexes and
 * not the tokens themselves.
 */
const type = { fontBase: '"Inter Variable", sans-serif', fontCode: '"JetBrains Mono Variable", ui-monospace, monospace' };
const shape = { appBorderRadius: 12, inputBorderRadius: 8 };

export const expressive = create({
  base: "dark",
  ...type,
  ...shape,
  colorPrimary: "#F4F4F1",
  colorSecondary: "#C9CACD",
  appBg: "#0E1016",
  appContentBg: "#0E1016",
  appPreviewBg: "#0E1016",
  appHoverBg: "#1F2128",
  appBorderColor: "#282A30",
  textColor: "#F4F4F1",
  textMutedColor: "#ADAFB5",
  textInverseColor: "#0E1016",
  barBg: "#17191F",
  barTextColor: "#ADAFB5",
  barHoverColor: "#F4F4F1",
  barSelectedColor: "#F4F4F1",
  buttonBg: "#1F2128",
  buttonBorder: "#3A3C43",
  booleanBg: "#17191F",
  booleanSelectedBg: "#3A3C43",
  inputBg: "#17191F",
  inputBorder: "#74767B",
  inputTextColor: "#F4F4F1",
});

export const calm = create({
  base: "light",
  ...type,
  ...shape,
  colorPrimary: "#173F32",
  colorSecondary: "#315344",
  appBg: "#EDE3CC",
  appContentBg: "#EDE3CC",
  appPreviewBg: "#EDE3CC",
  appHoverBg: "#F2EBDB",
  appBorderColor: "#D7CFB9",
  textColor: "#173F32",
  textMutedColor: "#4D6859",
  textInverseColor: "#EDE3CC",
  barBg: "#F7F2E8",
  barTextColor: "#4D6859",
  barHoverColor: "#173F32",
  barSelectedColor: "#173F32",
  buttonBg: "#F7F2E8",
  buttonBorder: "#A9B3A1",
  booleanBg: "#F2EBDB",
  booleanSelectedBg: "#F7F2E8",
  inputBg: "#F7F2E8",
  inputBorder: "#6D816F",
  inputTextColor: "#173F32",
});
