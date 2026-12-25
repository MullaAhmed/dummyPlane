import { describe, expect, it } from "vitest";
import { readSource } from "./cssBlocks";

const sheet = readSource("theme/excalidraw.css").replace(/\/\*[\s\S]*?\*\//g, "");
const excalidraw = readSource("../node_modules/@excalidraw/excalidraw/dist/prod/index.css");

describe("a text field on a node of ours", () => {
  const rule = /\n:root \.excalidraw\.excalidraw :is\(\[data-node-id\], \[data-chat-body\]\) :is\(textarea, input\[type="text"\]\) \{([^}]*)\}/.exec(sheet.replace(/\r/g, ""))?.[1] ?? "";

  it("is handed its own classes back for all that Excalidraw writes on a field", () => {
    const written = /\.excalidraw input\[type=text\],\.excalidraw textarea:not\(\.excalidraw-wysiwyg\)\{([^}]*)\}/.exec(excalidraw)?.[1];
    expect(written, "Excalidraw's rule for fields").toBeDefined();
    for (const declaration of written!.split(";")) {
      const property = declaration.split(":")[0].trim();
      // Its `border` shorthand carries the colour its hover and focus rules change.
      expect(rule, property).toContain(`${property}: revert-layer;`);
    }
  });
});
