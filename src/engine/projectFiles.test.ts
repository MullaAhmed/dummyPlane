import { expect, it } from "vitest";
import { fileLink } from "./projectFiles";

it("names a file as the Chat view does, whatever its name holds", () => {
  expect(["src/auth/guard.ts", "src/a (1)/[id].tsx", "README.md", "Makefile", "docs/my_notes.md"].map(fileLink)).toEqual([
    "[guard.ts](src/auth/guard.ts)",
    "[&#91;id&#93;.tsx](src/a%20%281%29/%5Bid%5D.tsx)",
    "[README.md](README.md)",
    "[Makefile](./Makefile)",
    "[my\\_notes.md](docs/my_notes.md)",
  ]);
});
