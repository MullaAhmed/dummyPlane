import { addons } from "storybook/manager-api";
import { create } from "storybook/theming/create";
import { expressive } from "./look";

// Storybook's frame in the app's dark theme.
addons.setConfig({
  theme: create({ ...expressive, brandTitle: "dummyPlane", brandImage: "./brand.svg", brandUrl: "./" }),
  sidebar: { showRoots: true },
  // The gallery has no controls and no actions: the whole height is its own.
  layoutCustomisations: { showPanel: (state, shown) => (state.storyId === "components--components" ? false : shown) },
});
