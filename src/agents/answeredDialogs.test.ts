import { beforeEach, expect, it, vi } from "vitest";
import { agentActivityStore } from "@/store/agentActivity";
import { terminalStatusStore } from "@/store/terminalStatus";
import { GONE_MS, lookAtAnswered } from "./answeredDialogs";
// Claude's own screens, as captured: its permission request with the auto-block line, then a turn at work.
import { PERMISSION as DIALOG, WORKING as RUNNING } from "./dialogFixtures";

const screen = vi.hoisted(() => ({ text: "" }));
const answered = vi.hoisted(() => vi.fn(() => Promise.resolve()));
vi.mock("@/nodes/terminal/registry", () => ({ freshText: () => screen.text }));
vi.mock("@/ipc/activity", () => ({ agentAnswered: answered }));
vi.mock("@excalidraw/excalidraw", () => ({}));

let since = 0;
const wait = (id: string) => agentActivityStore.getState().apply({ nodeId: id, activity: "waiting", since: (since += 1000) });

beforeEach(() => {
  answered.mockClear();
  agentActivityStore.setState({ activities: {}, under: {} });
  terminalStatusStore.setState({ statuses: { ada: { state: "running" } } });
});

it("records an answer once a dialog it saw has stayed gone", () => {
  wait("ada");
  screen.text = DIALOG;
  lookAtAnswered(0);
  screen.text = RUNNING;
  lookAtAnswered(100);
  expect(answered).not.toHaveBeenCalled();
  lookAtAnswered(100 + GONE_MS);
  lookAtAnswered(200 + GONE_MS);
  expect(answered).toHaveBeenCalledExactlyOnceWith("ada");
});

it("forgets a redraw that hid the dialog for a moment", () => {
  wait("ada");
  screen.text = DIALOG;
  lookAtAnswered(0);
  screen.text = RUNNING;
  lookAtAnswered(100);
  screen.text = DIALOG;
  lookAtAnswered(200);
  screen.text = RUNNING;
  lookAtAnswered(100 + GONE_MS);
  expect(answered).not.toHaveBeenCalled();
});

it("leaves a wait whose dialog it never read, and a screen that says nothing", () => {
  wait("ada");
  screen.text = RUNNING;
  lookAtAnswered(0);
  lookAtAnswered(GONE_MS * 2);
  screen.text = DIALOG;
  lookAtAnswered(GONE_MS * 3);
  screen.text = "";
  lookAtAnswered(GONE_MS * 4);
  lookAtAnswered(GONE_MS * 6);
  expect(answered).not.toHaveBeenCalled();
});
