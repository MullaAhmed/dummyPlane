import { expect, it } from "vitest";
import { cn } from "@/lib/utils";
import { buttonVariants } from "./button";

const classes = (props?: Parameters<typeof buttonVariants>[0]) => cn(buttonVariants(props)).split(" ");

it("greys the filled button by its ink on the field's fill, not at half of its own fill", () => {
  const filled = classes();
  expect(filled).toEqual(expect.arrayContaining(["disabled:bg-dp-field", "disabled:text-dp-text-3", "disabled:opacity-100"]));
  expect(filled).not.toContain("disabled:opacity-50");
  // A live one is as it was.
  expect(filled).toEqual(expect.arrayContaining(["bg-dp-accent", "text-dp-on-accent", "hover:bg-dp-accent/85"]));
});

it("leaves the other kinds greyed at half", () => {
  for (const variant of ["outline", "secondary", "ghost", "destructive", "link"] as const) {
    expect(classes({ variant }), variant).toContain("disabled:opacity-50");
    expect(classes({ variant }), variant).not.toContain("disabled:bg-dp-field");
  }
});
