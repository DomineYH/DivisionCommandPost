import { Container, Graphics, Text } from "pixi.js";
import { expect, test } from "vitest";
import { dropView } from "@/components/map/scene";

test("a removed marker frees its drawing data right away, not at the next Pixi GC", () => {
  const sym = new Graphics().rect(0, 0, 10, 10).fill(0xffffff);
  const bg = new Graphics().rect(0, 0, 40, 12).fill(0x000000);
  const root = new Container({ children: [sym] });
  const label = new Container({ children: [bg, new Text({ text: "보병" })] });
  const contexts = [sym.context, bg.context];
  dropView({ root, label });
  expect(root.destroyed && label.destroyed).toBe(true);
  for (const c of contexts) expect(c.destroyed).toBe(true);
});
