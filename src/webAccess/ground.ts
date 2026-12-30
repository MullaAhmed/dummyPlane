/**
 * The background a page in a paired browser draws under itself: the person's own, as the canvas draws it (index.css,
 * `.dp-ambient::before`), with their Dim and Blur. The pane of glass the page lays over it, which alone is frosted, is of
 * the tokens the page is sent with its colours (`t3/ground.ts`). A built-in picture is its CSS (one
 * of the app's files, its address in the build, which the server gives too); the person's own file is named, and the browser asks the server for it
 * by that name (`src-tauri/src/chat_client/remote.rs`): a new picture has a new name, so it crosses the network once.
 */
import { groundStore, isSharp, shownGround } from "@/app/ground";

/** What the page is told: null with a plain background. */
export function browserGround() {
  const id = shownGround();
  const file = id === "image" ? groundStore.getState().settings.file : null;
  if (id === "plain" || (id === "image" && !file)) return { dp: "ground", drawn: null } as const;
  const style = getComputedStyle(document.documentElement);
  const token = (name: string) => style.getPropertyValue(name).trim();
  return {
    dp: "ground",
    drawn: {
      picture: file ? null : token("--dp-ground-image"),
      file,
      dim: Number(token("--dp-ground-dim")) || 0,
      // A sharp picture alone is blurred: a gradient is soft already.
      blur: isSharp(id) ? parseFloat(token("--dp-ground-blur")) || 0 : 0,
      canvas: token("--dp-canvas"),
    },
  } as const;
}
