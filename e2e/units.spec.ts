import { expect, test, type Page } from "@playwright/test";
import { catalog } from "@/api/fake/data";
import type { Stat, UnitType } from "@/api/types";
import { ko } from "@/messages/ko";

const t = ko.units;
const statKeys = Object.keys(t.stats) as (keyof UnitType["stats"])[];

const statRow = (page: Page, key: keyof UnitType["stats"]) =>
  page
    .getByRole("table", { name: t.statsCaption })
    .getByRole("row")
    .filter({ has: page.getByRole("rowheader", { name: t.stats[key], exact: true }) });

const findStat = (pred: (s: Stat<unknown>) => boolean) =>
  catalog.unitTypes.flatMap((u) => statKeys.flatMap((k) => (u.stats[k] && pred(u.stats[k]) ? [{ unit: u, key: k, stat: u.stats[k] }] : [])))[0];

test("OR-5: a unit entry shows its stats, description and sources", async ({ page }) => {
  await page.goto("/units");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(t.title);

  const factionNav = page.getByRole("navigation", { name: t.factionsLabel });
  for (const f of catalog.factions) await expect(factionNav.getByRole("link", { name: f.name, exact: true })).toBeVisible();

  const first = catalog.unitTypes[0];
  await expect(page.getByRole("heading", { level: 2 })).toHaveText(first.name);
  await expect(page.getByText(first.description)).toBeVisible();
  await expect(page.getByText(first.organization)).toBeVisible();
  for (const key of statKeys) {
    const row = statRow(page, key);
    await expect(row).toHaveCount(1);
    const stat = first.stats[key];
    if (stat && stat.sources.length === 0) await expect(row).toContainText(t.unsourced);
  }
});

test("one value shows several sources with grades and the estimate mark", async ({ page }) => {
  const hit = findStat((s) => s.sources.length >= 2 && s.estimated && new Set(s.sources.map((c) => c.grade)).size >= 2);
  expect(hit, "fake catalog needs a value with mixed-grade sources and an estimate").toBeDefined();

  await page.goto(`/units?unit=${hit.unit.id}`);
  const row = statRow(page, hit.key);
  await expect(row.getByText(t.estimated, { exact: true })).toBeVisible();
  const items = row.getByRole("listitem");
  await expect(items).toHaveCount(hit.stat.sources.length);
  for (const [i, c] of hit.stat.sources.entries()) {
    await expect(items.nth(i)).toContainText(c.cite);
    await expect(items.nth(i).getByText(c.grade, { exact: true })).toBeVisible();
    if (c.page) await expect(items.nth(i)).toContainText(c.page);
  }
  await expect(row).not.toContainText(t.unsourced);
});

test("a value without sources says the source is unconfirmed", async ({ page }) => {
  const hit = findStat((s) => s.sources.length === 0);
  await page.goto(`/units?unit=${hit.unit.id}`);
  const row = statRow(page, hit.key);
  await expect(row).toContainText(t.unsourced);
  await expect(row.getByRole("listitem")).toHaveCount(0);
});

test("the screen explains the grades and the estimate mark", async ({ page }) => {
  await page.goto("/units");
  const legend = page.getByRole("region", { name: t.gradesTitle });
  for (const def of Object.values(t.grades)) await expect(legend).toContainText(def);
  await expect(legend).toContainText(t.estimatedNote);
});

test("/units?unit=<id> opens that entry and the list keeps the URL in step", async ({ page }) => {
  await page.goto("/units?unit=kpa-art");
  await expect(page.getByRole("heading", { level: 2 })).toHaveText("포병대대");
  const factionNav = page.getByRole("navigation", { name: t.factionsLabel });
  await expect(factionNav.getByRole("link", { name: "북한군", exact: true })).toHaveAttribute("aria-current", "true");

  await page.getByRole("navigation", { name: t.listLabel }).getByRole("link", { name: "보병대대", exact: true }).click();
  await expect(page).toHaveURL("/units?unit=kpa-inf");
  await expect(page.getByRole("heading", { level: 2 })).toHaveText("보병대대");

  await factionNav.getByRole("link", { name: "일본군", exact: true }).click();
  await expect(page).toHaveURL("/units?faction=ija");
  await expect(page.getByRole("heading", { level: 2 })).toHaveText(catalog.unitTypes.find((u) => u.faction === "ija")!.name);

  await page.reload();
  await expect(factionNav.getByRole("link", { name: "일본군", exact: true })).toHaveAttribute("aria-current", "true");
});
