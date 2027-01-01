// 1인 대전을 실제 서버로 돈다 (#106). 시간은 기다리지 않고 DB의 기준 시각을 과거로 옮긴다
import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import type { Hex } from "@/api";
import { center, mapSize } from "@/components/map/hex";
import { ko } from "@/messages/ko";
import { h1, newPlayer, sql } from "./kit";

const t = ko.battle, l = ko.lobby, soon = ko.ui.soon;
const HOUR = 60; // 게임 분
const MAP = { width: 44, height: 30 }; // 다부동

test.use({ viewport: { width: 1600, height: 1000 } });
test.describe.configure({ timeout: 120_000 });

const canvas = (page: Page) => page.getByRole("img", { name: ko.map.label }).locator("canvas");
const status = (page: Page) => page.getByRole("region", { name: t.status });
const panel = (page: Page) => page.getByRole("complementary", { name: t.panel });
const selection = (page: Page) => panel(page).getByRole("region", { name: t.selection });
const pause = (page: Page) => status(page).getByRole("button", { name: t.pause });
const resign = (page: Page) => page.getByRole("button", { name: t.resign.open, exact: true });
const pressed = (page: Page, on: boolean) => expect(pause(page)).toHaveAttribute("aria-pressed", String(on));

const row = (id: string) => JSON.parse(sql(`select to_jsonb(m) - 'state' from game.matches m where id = '${id}'`)[0]);
// ×1로 그만큼의 게임 분이 지난 것과 같다
const later = (id: string, minutes: number) => sql(`update game.matches set anchor_at = anchor_at - interval '${minutes} s' where id = '${id}' and speed = 1`);
const ended = (page: Page) => page.getByRole("link", { name: t.toResult });

// 로비에서 편성 화면까지. 시드를 고정해 돌릴 때마다 같은 전투다
async function create(page: Page) {
  await page.goto("/lobby");
  await page.getByLabel(l.speed).selectOption("1");
  await page.getByLabel(l.sides).selectOption({ label: l.noRooms.sideOptions.host_attacker });
  await page.getByRole("button", { name: l.noRooms.create, exact: true }).click();
  await expect(page).toHaveURL(/\/army\?match=[^&]+$/);
  const id = new URL(page.url()).searchParams.get("match")!;
  sql(`update game.matches set seed = 106 where id = '${id}'`);
  return id;
}

async function loadout(page: Page, mode: "manual" | "builtin") {
  const a = ko.army;
  await page.getByRole("radio", { name: /^국군/ }).check();
  for (const name of ["보병연대 (3개 대대)", "보병연대 (3개 대대)", "105mm 포병대대 (M3)", "수색중대"]) await page.getByRole("button", { name: a.more(name), exact: true }).click();
  await page.getByRole("radio", { name: a.command.modes[mode], exact: true }).check();
  await page.getByRole("button", { name: a.submit }).click();
}

async function battle(page: Page, mode: "manual" | "builtin") {
  const id = await create(page);
  await loadout(page, mode);
  await page.getByRole("button", { name: ko.deploy.submit }).click();
  await expect(canvas(page)).toBeVisible({ timeout: 15_000 });
  return id;
}

// 지도는 처음에 전체가 보이게 맞춰진다(scene.fit)
async function spot(page: Page, hex: Hex) {
  const box = (await canvas(page).boundingBox())!, { w, h } = mapSize(MAP.width, MAP.height), p = center(hex);
  const s = Math.min(5, Math.max(0.6, Math.min(box.width / w, box.height / h)));
  return { x: p.x * s + (box.width - w * s) / 2, y: p.y * s + (box.height - h * s) / 2 };
}
const clickHex = async (page: Page, hex: Hex) => canvas(page).click({ position: await spot(page, hex) });

// 전투가 끝난 기록을, 배포하는 빌드의 .wasm을 실은 이 페이지에서 재생한 끝 해시. 리플레이 끝점은 #107이라 DB의 줄로 기록을 만든다
async function replayed(page: Page, id: string): Promise<string> {
  const [record] = sql(`select setup || jsonb_build_object('mapId', map_id, 'seed', seed, 'ruleVersion', rule_version, 'dataVersion', data_version,
      'duration', end_minute, 'end', jsonb_build_object('reason', end_reason), 'endHash', end_hash,
      'inputs', (select coalesce(jsonb_agg(input || jsonb_build_object('at', at, 'order', seq)), '[]') from game.match_inputs where match_id = m.id))
    from game.matches m where id = '${id}'`);
  await page.route("**/rules_wasm.js", (r) => r.fulfill({ contentType: "text/javascript", body: readFileSync("src/api/core/pkg/rules_wasm.js", "utf8") }));
  const built = page.waitForResponse(/\/_next\/static\/.*\.wasm$/);
  await page.goto("/units"); // 코어를 싣는 화면
  const wasm = (await built).url();
  return page.evaluate(async ([record, wasm]) => {
    const core = await import(/* webpackIgnore: true */ `${location.origin}/rules_wasm.js`);
    await core.default({ module_or_path: wasm });
    return core.Replay.open(record).hash();
  }, [record, wasm]);
}

test("a battle from the lobby to its result; the browser's core plays its record to the same end", async ({ page }) => {
  await newPlayer(page);
  const id = await battle(page, "builtin");
  await expect(page.getByText(/적 위치 갱신/)).toHaveCount(0);

  // 내장 AI가 적과 만날 때까지 간 뒤 멈춘다. 멈춘 동안에는 표지가 그대로다
  const contact = async () => {
    let first: Hex | undefined;
    // 새 sync를 그리기 전에는 표지의 자리가 잠깐 없다
    await expect.poll(async () => ([first] = JSON.parse((await canvas(page).getAttribute("data-contacts")) ?? "[]")).length, { timeout: 5_000 }).toBeGreaterThan(0);
    return first!;
  };
  await expect(async () => {
    if (row(id).paused) await page.keyboard.press("Space");
    await pressed(page, false);
    later(id, HOUR);
    await contact();
    await page.keyboard.press("Space");
    await expect.poll(() => row(id).paused).toBe(true);
    await page.waitForResponse(/\/sync$/);
    await contact();
  }).toPass({ timeout: 60_000, intervals: [0] });

  // 여러 부대의 이동과 공격. 내장 AI의 부대는 명령을 받으면 수동 지정이 된다
  const regiments = panel(page).getByRole("group", { name: t.groups }).getByRole("button", { name: /연대$/ });
  const human = (type: string) => Number(sql(`select count(*) from game.match_orders where match_id = '${id}' and issuer = 'human' and command->>'type' = '${type}'`)[0]);
  await regiments.nth(0).click();
  await expect(selection(page).getByText(t.aiCommand(t.setupModes.builtin))).toBeVisible();
  await page.keyboard.press("m");
  await clickHex(page, { q: 22, r: 13 });
  await expect.poll(() => human("move")).toBeGreaterThan(1);
  await expect(selection(page).getByText(t.manualMark, { exact: true })).toBeVisible();
  await regiments.nth(1).click();
  await page.keyboard.press("a");
  await clickHex(page, await contact());
  await expect.poll(() => human("attack")).toBeGreaterThan(0);

  // 수동 지정을 되돌린다
  await selection(page).getByRole("button", { name: t.toAi(t.setupModes.builtin) }).click();
  await expect(selection(page).getByText(t.aiCommand(t.setupModes.builtin))).toBeVisible();
  await page.keyboard.press("u");
  const roster = page.getByRole("region", { name: t.roster });
  await expect(roster.getByRole("definition").filter({ hasText: t.rosterView.manualCount(3) })).toBeVisible();

  // 새로 고쳐도 멈춘 그 자리다. 다시 돌리면 앞으로 간다
  const clock = status(page).getByText(/^\d일차 \d\d:\d\d$/), before = await clock.textContent(), minute: number = row(id).minute;
  await page.reload();
  await expect(clock).toHaveText(before!);
  await pressed(page, true);
  await page.keyboard.press("3");
  await expect(status(page).getByRole("button", { name: t.speed(5), exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect.poll(() => row(id).minute).toBeGreaterThan(minute);
  await page.keyboard.press("1");
  await expect.poll(() => row(id).speed).toBe(1);

  await status(page).getByRole("button", { name: t.aiLog, exact: true }).click();
  const log = page.getByRole("dialog").getByRole("row").filter({ hasText: t.window.commanders.builtin });
  await expect(log.first()).toBeVisible();
  await page.keyboard.press("Escape");
  await expect.poll(() => row(id).paused).toBe(false);

  later(id, 36 * HOUR);
  await ended(page).click();
  await expect(page.getByText(new RegExp(`· ${ko.result.endReasons.time}$`))).toBeVisible();
  const { end_minute, end_hash } = row(id);
  expect(end_minute).toBe(36 * HOUR);
  expect(await replayed(page, id)).toBe(end_hash);
});

test("coming back after 35 hours does not block the page", async ({ page, context }) => {
  await newPlayer(page);
  const id = await battle(page, "builtin");
  await page.goto("/lobby");
  later(id, 35 * HOUR);

  const back = await context.newPage();
  await back.addInitScript(() => {
    const w = window as unknown as { tasks: number[] };
    w.tasks = [];
    new PerformanceObserver((list) => list.getEntries().forEach((e) => w.tasks.push(Math.round(e.duration)))).observe({ type: "longtask", buffered: true });
    // GPU 없는 기계에서는 그리기 호출이 비운 시간과 관계없이 0.3~0.5초씩 막는다. 그 호출만 빼고 나머지를 모두 잰다
    const gl = WebGL2RenderingContext.prototype;
    gl.drawElements = gl.drawArrays = gl.drawElementsInstanced = gl.drawArraysInstanced = () => {};
  });
  await back.goto(`/battle?match=${id}`);
  await expect(canvas(back)).toBeVisible({ timeout: 15_000 });
  expect(row(id).minute).toBeGreaterThanOrEqual(35 * HOUR);
  await back.waitForTimeout(1_000);
  const tasks = await back.evaluate(() => (window as unknown as { tasks: number[] }).tasks);
  console.log(`50 ms가 넘는 작업: ${tasks.join(", ") || "없음"}`);
  expect(Math.max(0, ...tasks)).toBeLessThan(200);

  later(id, HOUR);
  await ended(back).click();
  await expect(back.getByText(new RegExp(`· ${ko.result.endReasons.time}$`))).toBeVisible();
  expect(await replayed(back, id)).toBe(row(id).end_hash);
});

test("lost answers, pressing twice, resigning, and a battle that a new version voids", async ({ page }) => {
  // 서버는 받았는데 답만 잃는다
  const lose = (path: string) =>
    page.route(`**/api/matches/*/${path}`, async (r) => {
      await r.fetch();
      await r.abort();
    }, { times: 1 });
  await newPlayer(page);
  const first = await create(page);
  await lose("loadout");
  await loadout(page, "manual");
  await expect(page.getByRole("button", { name: ko.deploy.submit })).toBeVisible();
  await expect(resign(page)).toHaveCount(0);
  await lose("deploy");
  await page.getByRole("button", { name: ko.deploy.submit }).click();
  await expect(canvas(page)).toBeVisible({ timeout: 15_000 });

  // 멈춤의 답을 잃고 곧바로 다시 누른다: 멈춤은 한 번만 세고 전투는 돌아간다
  await pressed(page, false);
  await lose("control");
  await page.keyboard.press("Space");
  await pressed(page, true);
  await page.keyboard.press("Space");
  await pressed(page, false);
  await expect.poll(() => row(first).command_count, { timeout: 10_000 }).toBe(2);
  expect(row(first).paused).toBe(false);
  await page.waitForResponse(/\/sync$/);
  await pressed(page, false);

  // 끝나지 않은 전투가 있으면 그것을 연다
  await page.goto("/lobby");
  await page.getByRole("button", { name: l.noRooms.create, exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/battle\\?match=${first}&resumed=1$`));
  await expect(page.getByRole("status").filter({ hasText: l.resumed })).toBeVisible();

  await resign(page).click();
  const dialog = page.getByRole("dialog", { name: t.resign.title });
  await expect.poll(() => row(first).paused).toBe(true);
  await dialog.getByRole("button", { name: t.resign.cancel }).click();
  await expect.poll(() => row(first).paused).toBe(false);
  await resign(page).click();
  await lose("resign");
  await dialog.getByRole("button", { name: t.resign.confirm }).click();
  await ended(page).click();
  await expect(page.getByText(new RegExp(`· ${ko.result.endReasons.resign}$`))).toBeVisible();
  expect(row(first)).toMatchObject({ end_reason: "resign", end_side: "attacker" });

  const second = await battle(page, "manual");
  expect(second).not.toBe(first);
  sql(`update game.matches set rule_version = 'old' where id = '${second}'`);
  await ended(page).click();
  await expect(page.getByText(ko.result.voidVersion)).toBeVisible();
});

test("what is not there yet says so, cannot be pressed and asks the server nothing", async ({ page }) => {
  const asked: string[] = [];
  page.on("request", (r) => /\/api\//.test(r.url()) && asked.push(new URL(r.url()).pathname));
  await newPlayer(page);
  for (const kind of ["ranked", "friendly", "practice", "league"] as const) await expect(page.getByRole("radio", { name: new RegExp(`^${l.kinds[kind]}.*${soon}$`) })).toBeDisabled();
  await expect(page.getByRole("radio", { name: new RegExp(`^${l.kinds.solo}`) })).toBeChecked();
  for (const tab of [l.tabs.code, l.tabs.open]) await expect(page.getByRole("tab", { name: `${tab} · ${soon}` })).toBeDisabled();
  await expect(page.getByRole("region", { name: l.auto.title })).toContainText(soon);
  await expect(page.getByRole("tabpanel")).not.toContainText(/방 만들기|방 유형|방장/);
  await page.goto("/settings");
  await expect(page.getByRole("region", { name: ko.account.keys.title })).toContainText(soon);
  for (const path of ["/lobby/join/ABC123", "/lobby/room/r1"]) {
    await page.goto(path);
    await expect(h1(page)).toHaveText(l.room.title);
    await expect(page.getByRole("main")).toContainText(soon);
  }
  await page.waitForLoadState("networkidle");
  expect(asked).toContain("/api/me");
  expect(asked.filter((path) => /^\/api\/(rooms|queue|keys|ai-models)/.test(path))).toEqual([]);
});
