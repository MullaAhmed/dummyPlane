import { defineComponent } from "@openuidev/react-lang";
import { z } from "zod/v4";

/**
 * The items of Tabs and Accordion, with their content widened to any component
 * (card B3 of the output-nodes plan). The kit's `content` slot takes only
 * "content" parts: no Stack, Card, Tag, MetricIndicator, single Button,
 * Accordion or Tabs, so a strip of figures inside a Tab would be refused.
 * The items draw nothing themselves; their parents render
 * `renderNode(item.props.content)`, so widening the item's schema is enough.
 */
// A schema of each: the library names a component by its schema, two sharing one would be one.
const item = () => z.object({ value: z.string(), trigger: z.string(), content: z.array(z.any()) });

export const TabItem = defineComponent({
  name: "TabItem",
  description: "value is a unique id, trigger is the tab's label (write its count into it: \"Failing · 3\"), content is an array of any components",
  props: item(),
  component: () => null,
});

export const AccordionItem = defineComponent({
  name: "AccordionItem",
  description: "value is a unique id, trigger is the title shown when it is folded, content is an array of any components",
  props: item(),
  component: () => null,
});
