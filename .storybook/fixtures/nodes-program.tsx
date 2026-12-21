/*
 * A story of one OpenUI program (src/openui): drawn as an output node's body draws it, on the surface, at its width,
 * its Buttons live (they would type into an agent; here they only read "Sent").
 */
import type { OutputActions } from "@/openui/actions";
import { GeneratedText } from "@/openui/GeneratedText";
import { MARK } from "./nodes-outputs";

const ACTIONS: OutputActions = { send: () => true };

export function Program({ ui, width = 528 }: { ui: string; width?: number }) {
  return (
    <div className="rounded-xl border border-dp-line bg-dp-surface p-4 text-dp-text select-text" style={{ width }}>
      <GeneratedText text={`${ui}${MARK}`} actions={ACTIONS} />
    </div>
  );
}

/** `export const Name: Story = program(ui)`; `width` is the body's, 528 px as a node of the default size. */
export const program = (ui: string, width?: number) => ({ render: () => <Program ui={ui} width={width} /> });

/** A picture for the Image stories, drawn here: `read_output_image`'s frame (type, modification time, PNG bytes). */
export function imageFrame(label = "Sign in", width = 640, height = 400): number[] {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const g = canvas.getContext("2d")!;
  g.fillStyle = "#1d2433";
  g.fillRect(0, 0, width, height);
  g.fillStyle = "#e8e9ee";
  g.fillRect(width / 2 - 140, 90, 280, 220);
  g.fillStyle = "#1d2433";
  g.font = "bold 28px sans-serif";
  g.textAlign = "center";
  g.fillText(label, width / 2, 140);
  g.fillStyle = "#c9ccd6";
  g.fillRect(width / 2 - 110, 165, 220, 34);
  g.fillRect(width / 2 - 110, 212, 220, 34);
  g.fillStyle = "#3b5bdb";
  g.fillRect(width / 2 - 110, 260, 220, 34);
  const png = atob(canvas.toDataURL("image/png").split(",")[1]);
  return [0, 0, 0, 0, 0, 0, 0, 0, 1, ...Array.from(png, (c) => c.charCodeAt(0))];
}
