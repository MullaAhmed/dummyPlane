import { describe, expect, it } from "vitest";
import { DASHES, GUARDED, PERMISSION, PERMISSION_FOR_GOOD, PLAN, QUESTION, RULE } from "@/agents/dialogFixtures";
import { parentMayPick, readDialog } from "@/agents/parentControl";
import { cutShort, outwardCommand } from "./outward";

/** A Bash permission request of Claude Code running `command`, its lines bordered as Claude draws them. */
const permission = (...command: string[]) =>
  [RULE, " Bash command", " Do the next step", DASHES, ...command.map((line) => ` │ ${line}`), DASHES, "", " Do you want to proceed?", " ❯ 1. Yes", "   2. No", "", " Esc to cancel · Tab to amend"].join("\n");

/** Whether a Decider may pick `option` of the dialog on `screen`, and an ordinary parent. */
function mayPick(screen: string, option: string) {
  const read = readDialog(screen, "claude")!;
  const choice = read.dialog.options.find((o) => o.includes(option))!;
  return {
    decider: parentMayPick(read.dialog, choice, { guard: read.guard, decider: { lines: read.lines } }),
    parent: parentMayPick(read.dialog, choice, { guard: read.guard }),
  };
}

describe("an outward-facing command", () => {
  it("is found wherever the command stands in the line", () => {
    expect(outwardCommand(["git push origin main"])).toBe("git push");
    expect(outwardCommand(["npm test && git push --force-with-lease"])).toBe("git push");
    expect(outwardCommand(["git -C D:/Projects/app push"])).toBe("git push");
    expect(outwardCommand(["gh release create v1.2.0 --notes x"])).toBe("gh release");
    expect(outwardCommand(["gh pr merge 42 --squash"])).toBe("gh pr");
    expect(outwardCommand(["gh api repos/x/y/issues -X POST -f title=t"])).toBe("gh api");
    expect(outwardCommand(["npm publish --access public"])).toBe("publish a package");
    expect(outwardCommand(["pnpm publish"])).toBe("publish a package");
    expect(outwardCommand(["cargo publish"])).toBe("publish a package");
    expect(outwardCommand(["docker push ghcr.io/x/y:1"])).toBe("push an image");
    expect(outwardCommand(["vercel --prod"])).toBe("deploy");
    expect(outwardCommand(["npx wrangler deploy"])).toBe("deploy");
    expect(outwardCommand(["terraform apply -auto-approve"])).toBe("change infrastructure");
    expect(outwardCommand(["kubectl apply -f deploy.yaml"])).toBe("change a cluster");
    expect(outwardCommand(["curl -X POST https://hooks.slack.com/services/x -d '{}'"])).toBe("send a request");
  });

  it("is found when the terminal wrapped it over two lines, at a space or in a word", () => {
    expect(outwardCommand(["│ npm test && git", "│ push origin main"])).toBe("git push");
    expect(outwardCommand(["│ npm test && git pu", "│ sh origin main"])).toBe("git push");
  });

  it("is found in an MCP tool that sends or publishes", () => {
    expect(outwardCommand(["Tool use", "slack - send_message(channel: \"#team\") (MCP)"])).toBe("an MCP tool that sends or publishes");
    expect(outwardCommand(["github - create_pull_request(title: \"x\") (MCP)"])).toBe("an MCP tool that sends or publishes");
  });

  it("is not a command that stays on this machine", () => {
    for (const command of ["npm test", "git status --short", "git commit -m 'fix'", "git log --oneline -5", "gh pr view 42", "gh issue list", "cargo test", "pnpm build", "curl http://localhost:1420/api/health", "curl -X POST http://127.0.0.1:8080/run -d '{}'", "docker compose up -d"]) {
      expect(outwardCommand([command]), command).toBeNull();
    }
  });

  it("tells a line cut where the screen ran out", () => {
    expect(cutShort(["rm -rf build && npm run b…"])).toBe(true);
    expect(cutShort(["npm run build"])).toBe(false);
  });
});

describe("what a Decider may pick (parentMayPick with the Decider's context)", () => {
  it("refuses Yes to a push, which a parent may give once, and keeps No", () => {
    const push = permission("npm test && git push origin main");
    expect(mayPick(push, "Yes").parent).toBeNull();
    expect(mayPick(push, "Yes").decider).toContain("Yes is refused for a Decider");
    expect(mayPick(push, "Yes").decider).toContain("git push");
    expect(mayPick(push, "No").decider).toBeNull();
  });

  it("allows a plain npm test once, as a parent may", () => {
    const test = permission("npm test");
    expect(mayPick(test, "Yes").decider).toBeNull();
    expect(mayPick(PERMISSION_FOR_GOOD, "1. Yes").decider).toBeNull();
    // Never what approves beyond this once.
    expect(mayPick(PERMISSION_FOR_GOOD, "don't ask again").decider).not.toBeNull();
  });

  it("refuses Yes to a command it cannot read whole", () => {
    const cut = permission(`npm run ${"x".repeat(400)}`);
    expect(mayPick(cut, "Yes").parent).toBeNull();
    expect(mayPick(cut, "Yes").decider).toContain("cut on the screen");
  });

  it("leaves a guard's prompt to the user, even No, which a parent may pick", () => {
    expect(mayPick(GUARDED, "No").parent).toBeNull();
    expect(mayPick(GUARDED, "No").decider).toContain("guard raised is the user's");
    expect(mayPick(GUARDED, "Yes").decider).toContain("guard raised is the user's");
  });

  it("picks a question's option and a plan's manual approval as a parent does, never one that changes the mode", () => {
    expect(mayPick(QUESTION, "Postgres").decider).toBeNull();
    expect(mayPick(QUESTION, "Type something").decider).not.toBeNull();
    expect(mayPick(PLAN, "manually approve").decider).toBeNull();
    expect(mayPick(PLAN, "auto-accept").decider).not.toBeNull();
  });

  it("reads the captured request whose command wraps over three lines: a delete, no outward command", () => {
    expect(mayPick(PERMISSION, "Yes").decider).toBeNull();
  });
});
