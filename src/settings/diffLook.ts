import { chatSettingsStore } from "./chatSettings";

/**
 * Settings > Chat > "Wrap long lines" and Themes > "Diff colours", worn by every diff the app draws: the page's root says
 * it, and `src/index.css` (the block marked diff-look) does the rest, so no line of a diff is drawn again for it.
 */
export function wearDiffLook(root: HTMLElement = document.documentElement): () => void {
  const wear = () => {
    const { wordWrap, diffColorScheme } = chatSettingsStore.getState();
    root.toggleAttribute("data-diff-wrap", wordWrap);
    root.dataset.diffColors = diffColorScheme;
  };
  wear();
  return chatSettingsStore.subscribe(wear);
}
