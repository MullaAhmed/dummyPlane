// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from "vitest";
import { readToasts, roomFor, tellToasts, toastStackStore } from "./toasts";

const window1440 = { width: 1440, height: 900 };
/** The page's frame under the bar and beside the rail. */
const frame = { right: 1394, bottom: 900 };

afterEach(() => toastStackStore.setState({ stack: null }));

describe("the page's notices beside the app's", () => {
  it("keep their own place under the app's toasts at the top: there is nothing in the corner to stand over", () => {
    const list = (y: string) => {
      document.body.innerHTML = `<ol data-sonner-toaster data-y-position="${y}" style="bottom: 72px; right: 70px"><li data-sonner-toast></li></ol>`;
      return readToasts();
    };
    expect(list("bottom")).toMatchObject({ bottom: 72, right: 70 });
    expect(list("top")).toBeNull();
    document.body.innerHTML = "";
  });

  it("stand in their own place with none of the app's, and a gap above them else", () => {
    expect(roomFor(null, frame, window1440)).toBe(0);
    // One toast of 64 px, 72 from the window's foot: the page's stand 12 px above it.
    expect(roomFor({ height: 64, bottom: 72, right: 70 }, frame, window1440)).toBe(76);
    // The terminals' dock under the page has lifted its foot already.
    expect(roomFor({ height: 64, bottom: 72, right: 70 }, { ...frame, bottom: 700 }, window1440)).toBe(0);
    // Nor do they move where a side panel stands between the two.
    expect(roomFor({ height: 64, bottom: 72, right: 70 }, { ...frame, right: 1000 }, window1440)).toBe(0);
  });

  it("are told of them once the page is there, and only when that changed", () => {
    const told: object[] = [];
    const one = tellToasts({ getBoundingClientRect: () => ({ ...frame, right: innerWidth - 46, bottom: innerHeight }) } as unknown as HTMLIFrameElement, (message) => told.push(message));
    toastStackStore.setState({ stack: { height: 40, bottom: 72, right: 70 } });
    expect(told).toEqual([]);
    one.ready();
    toastStackStore.setState({ stack: { height: 40, bottom: 72, right: 70 } });
    toastStackStore.setState({ stack: null });
    expect(told).toEqual([{ dp: "toasts", room: 52 }, { dp: "toasts", room: 0 }]);
    one.stop();
    toastStackStore.setState({ stack: { height: 40, bottom: 72, right: 70 } });
    expect(told).toHaveLength(2);
  });
});
