// @vitest-environment happy-dom
import { afterEach, expect, it } from "vitest";
import { DEFAULT_GROUND_SETTINGS, groundStore } from "@/app/ground";
import { browserGround } from "./ground";

const root = () => document.documentElement.style;
const tokens = () => {
  for (const [name, value] of Object.entries({ "--dp-ground-image": "linear-gradient(red, blue)", "--dp-ground-dim": "0.45", "--dp-ground-blur": "12px", "--dp-canvas": "#0e1016" })) root().setProperty(name, value);
};
const set = (id: "plain" | "aurora" | "fresco" | "image", file: string | null = null) => groundStore.setState({ settings: { ...DEFAULT_GROUND_SETTINGS, id, file }, failed: null });

afterEach(() => {
  set("plain");
  document.documentElement.removeAttribute("style");
});

it("says nothing is drawn on a plain background, nor for a picture of one's own with no file", () => {
  tokens();
  set("plain");
  expect(browserGround()).toEqual({ dp: "ground", drawn: null });
  set("image");
  expect(browserGround()).toEqual({ dp: "ground", drawn: null });
});

it("sends a built-in picture as its CSS, never blurred, with the person's Dim", () => {
  tokens();
  set("aurora");
  expect(browserGround().drawn).toEqual({ picture: "linear-gradient(red, blue)", file: null, dim: 0.45, blur: 0, canvas: "#0e1016" });
});

it("sends a picture of the app's own files by its address in the build, with the person's Blur", () => {
  tokens();
  root().setProperty("--dp-ground-image", "url(/assets/fresco-1a2b3c.webp)");
  set("fresco");
  expect(browserGround().drawn).toEqual({ picture: "url(/assets/fresco-1a2b3c.webp)", file: null, dim: 0.45, blur: 12, canvas: "#0e1016" });
});

it("names the person's own file, with their Blur: the browser asks for it by name, and the app sends no bytes", () => {
  tokens();
  set("image", "bg-1767077000000.jpg");
  expect(browserGround().drawn).toMatchObject({ file: "bg-1767077000000.jpg", picture: null, blur: 12, dim: 0.45 });
  expect(JSON.stringify(browserGround())).not.toContain("linear-gradient");
});
