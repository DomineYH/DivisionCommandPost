import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { contrastRatio } from "./contrast";
import { colors, textPairs } from "./tokens";

test("contrast ratio matches known WCAG values", () => {
  expect(contrastRatio("#000000", "#ffffff")).toBeCloseTo(21, 5);
  expect(contrastRatio("#ffffff", "#ffffff")).toBeCloseTo(1, 5);
  // WebAIM 대비 검사기: #777777 on #ffffff = 4.48:1, #767676 on #ffffff = 4.54:1
  expect(contrastRatio("#777777", "#ffffff")).toBeCloseTo(4.48, 2);
  expect(contrastRatio("#ffffff", "#767676")).toBeCloseTo(4.54, 2);
});

test.each(textPairs.map((p) => [p.fg, p.bg, p.large ? 3 : 4.5] as const))(
  "%s text on %s meets WCAG AA (%s:1)",
  (fg, bg, min) => {
    expect(contrastRatio(colors[fg], colors[bg])).toBeGreaterThanOrEqual(min);
  },
);

test("globals.css declares every color token with the same value", () => {
  const css = readFileSync(new URL("../../app/globals.css", import.meta.url), "utf8");
  const declared = Object.fromEntries(
    [...css.matchAll(/--color-([a-z0-9-]+):\s*(#[0-9a-f]{6})\s*;/gi)].map((m) => [m[1], m[2].toLowerCase()]),
  );
  const expected = Object.fromEntries(
    Object.entries(colors).map(([k, v]) => [k.replace(/[A-Z0-9]/g, (c) => `-${c.toLowerCase()}`), v]),
  );
  expect(declared).toEqual(expected);
});
