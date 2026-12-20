// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it } from "vitest";
import { agentUnheardStore, setUnheard } from "@/store/agentUnheard";
import { UnheardCard } from "./UnheardCard";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  agentUnheardStore.setState({ nodes: {} });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

const card = () => host.querySelector("[data-unheard-card]");

it("says on the card that the delete question does not work, and goes once the session is heard", async () => {
  await act(async () => root.render(<UnheardCard nodeId="n1" />));
  expect(card()).toBeNull();
  await act(async () => setUnheard("n2", true));
  expect(card()).toBeNull();
  await act(async () => setUnheard("n1", true));
  expect(card()?.textContent).toContain("The delete question does not work in this terminal");
  expect(card()?.textContent).toContain("restart it");
  await act(async () => setUnheard("n1", false));
  expect(card()).toBeNull();
  expect(agentUnheardStore.getState().nodes).toEqual({ n2: true });
});
