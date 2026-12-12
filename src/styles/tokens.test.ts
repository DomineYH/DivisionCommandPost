import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { contrastRatio } from "./contrast";
import { colors, forbiddenPairs, surfaces, textColors, textPairs, type ColorToken } from "./tokens";

const AA = 4.5;
const kebab = (name: string) => name.replace(/[A-Z0-9]/g, (c) => `-${c.toLowerCase()}`);
const tokenOf = (cssVar: string) => Object.keys(colors).find((k) => kebab(k) === cssVar) as ColorToken;
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

test("contrast ratio matches known WCAG values", () => {
  expect(contrastRatio("#000000", "#ffffff")).toBeCloseTo(21, 5);
  expect(contrastRatio("#ffffff", "#ffffff")).toBeCloseTo(1, 5);
  // WebAIM 대비 검사기: #777777 on #ffffff = 4.48:1, #767676 on #ffffff = 4.54:1
  expect(contrastRatio("#777777", "#ffffff")).toBeCloseTo(4.48, 2);
  expect(contrastRatio("#ffffff", "#767676")).toBeCloseTo(4.54, 2);
});

const isForbidden = (fg: string, bg: string) => forbiddenPairs.some((p) => p.fg === fg && p.bg === bg);

test.each(textColors.flatMap((fg) => surfaces.map((bg) => [fg, bg] as const)))(
  "%s text on %s meets WCAG AA unless it is listed as forbidden",
  (fg, bg) => {
    const ratio = contrastRatio(colors[fg], colors[bg]);
    // 금지 목록이 실제 미달 조합과 어긋나지 않게 양쪽을 본다
    if (isForbidden(fg, bg)) expect(ratio).toBeLessThan(AA);
    else expect(ratio).toBeGreaterThanOrEqual(AA);
  },
);

test.each(textPairs.map((p) => [p.fg, p.bg] as const))("%s text on %s meets WCAG AA", (fg, bg) => {
  expect(contrastRatio(colors[fg], colors[bg])).toBeGreaterThanOrEqual(AA);
});

test("input placeholder text meets WCAG AA on the input background", () => {
  const css = read("../components/ui/Field.module.css");
  const bg = css.match(/\.control\s*{[^}]*background:\s*var\(--color-([a-z0-9-]+)\)/)?.[1];
  const fg = css.match(/\.control::placeholder\s*{[^}]*color:\s*var\(--color-([a-z0-9-]+)\)/)?.[1];
  expect(bg && fg).toBeTruthy();
  expect(contrastRatio(colors[tokenOf(fg!)], colors[tokenOf(bg!)])).toBeGreaterThanOrEqual(AA);
});

test("globals.css declares every color token with the same value", () => {
  const css = read("../../app/globals.css");
  const declared = Object.fromEntries(
    [...css.matchAll(/--color-([a-z0-9-]+):\s*(#[0-9a-f]{6})\s*;/gi)].map((m) => [m[1], m[2].toLowerCase()]),
  );
  const expected = Object.fromEntries(Object.entries(colors).map(([k, v]) => [kebab(k), v]));
  expect(declared).toEqual(expected);
});
