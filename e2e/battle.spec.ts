import { expect, test, type Page } from "@playwright/test";
import type { Hex } from "@/api";
import { center, mapSize } from "@/components/map/hex";
import { ko } from "@/messages/ko";

const t = ko.battle;
// 다부동 지도 44×30. seed의 전투: demo는 혼자 연습(국군 공격측, 수동), versus는 친선전(국군 공격측, 내장 AI 지휘, 배속 ×1 고정).
// 국군 편성의 그룹: 사단 직할(본부·포병·박격포·수색·공병·대전차·전차)과 보병연대(제11·12·15연대, 각 대대 셋).
const MAP = { width: 44, height: 30 };
const INF = "제11연대";
const DIRECT = t.noGroup;
const panel = (page: Page) => page.getByRole("complementary", { name: t.panel });
const status = (page: Page) => page.getByRole("region", { name: t.status });
const selection = (page: Page) => panel(page).getByRole("region", { name: t.selection });
const pending = (page: Page) => panel(page).getByRole("region", { name: t.pending });
const group = (page: Page, name: string) => panel(page).getByRole("group", { name: t.groups }).getByRole("button", { name, exact: true });
const only = (page: Page, name: RegExp) => panel(page).getByRole("button", { name });
const toast = (page: Page, text: string) => page.getByRole("status").filter({ hasText: text });

// 각본 전투는 매 프레임 그린다: 다른 스펙과 함께 도는 CI의 소프트웨어 GL에서는 느리다
test.beforeEach(() => test.slow());

async function open(page: Page, url: string) {
  await page.goto(url);
  await expect(page.getByRole("img", { name: ko.map.label }).locator("canvas")).toBeVisible({ timeout: 15_000 });
}

// 지도는 처음에 전체가 보이게 맞춰진다(scene.fit): 그 카메라로 칸 중심의 캔버스 좌표를 구한다(deploy.spec.ts와 같다)
async function clickHex(page: Page, hex: Hex, button: "left" | "right" = "left") {
  const canvas = page.getByRole("img", { name: ko.map.label }).locator("canvas");
  const box = (await canvas.boundingBox())!;
  const { w, h } = mapSize(MAP.width, MAP.height);
  const s = Math.min(5, Math.max(0.6, Math.min(box.width / w, box.height / h)));
  const p = center(hex);
  await canvas.click({ button, position: { x: p.x * s + (box.width - w * s) / 2, y: p.y * s + (box.height - h * s) / 2 } });
}

// 한 부대만 고르고 그 칸을 패널에서 읽는다
async function pick(page: Page, groupName: string, unit: RegExp): Promise<Hex> {
  await group(page, groupName).click();
  await only(page, unit).first().click();
  const m = (await selection(page).innerText()).match(/\((\d+),(\d+)\)/)!;
  return { q: Number(m[1]), r: Number(m[2]) };
}

test("BT-8: a solo battle has pace buttons, and Space and number keys pause and change speed", async ({ page }) => {
  await open(page, "/battle");
  const pace = page.getByRole("group", { name: t.pace });
  await expect(pace.getByRole("button", { name: t.speed(1), exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(status(page).getByText(t.fixed(1))).toHaveCount(0);
  await page.keyboard.press("Space");
  await expect(pace.getByRole("button", { name: t.pause })).toHaveAttribute("aria-pressed", "true");
  await expect(status(page).getByText(t.realPaused)).toBeVisible();
  await page.keyboard.press("3");
  await expect(pace.getByRole("button", { name: t.speed(5), exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(pace.getByRole("button", { name: t.pause })).toHaveAttribute("aria-pressed", "false");
  // 버튼을 누른 뒤에도 Space는 일시정지 한 번만이다(초점 둔 버튼을 다시 누르지 않는다)
  // ×10이면 데모 180분이 현실 18초에 끝난다
  await pace.getByRole("button", { name: t.speed(2), exact: true }).click();
  await expect(pace.getByRole("button", { name: t.speed(2), exact: true })).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("Space");
  await expect(pace.getByRole("button", { name: t.pause })).toHaveAttribute("aria-pressed", "true");
  await expect(pace.getByRole("button", { name: t.speed(2), exact: true })).toHaveAttribute("aria-pressed", "false");
});

// 멈춰 둔다: 부대가 제자리에 있다
// 적 표지는 캔버스에만 그려진다. 장면은 아군 시야 안의 표지를 그려 클릭이 맞는 자리가 되면 캔버스에 data-contacts를 단다.
// 받은 sync를 아직 그리지 않았거나 표지가 미끄러지는 중이면 없으니, 시계를 한 프레임씩 돌려 그려질 때까지 기다린다
async function contactHexes(page: Page): Promise<Hex[]> {
  const canvas = page.getByRole("img", { name: ko.map.label }).locator("canvas");
  let raw: string | null = null;
  await expect.poll(async () => {
    raw = await canvas.getAttribute("data-contacts");
    if (raw === null) await page.clock.runFor(16);
    return raw !== null;
  }, { intervals: [0] }).toBe(true);
  return (JSON.parse(raw!) as { q: number; r: number }[]).map(({ q, r }) => ({ q, r }));
}

async function openPaused(page: Page) {
  await open(page, "/battle");
  await page.keyboard.press("Space");
  await expect(page.getByRole("group", { name: t.pace }).getByRole("button", { name: t.pause })).toHaveAttribute("aria-pressed", "true");
}

test("BT-2: units are picked by group (Shift adds), and a blocked order says why or how many of them can take it", async ({ page }) => {
  await openPaused(page);
  await expect(selection(page).getByRole("heading", { name: t.noneTitle })).toBeVisible();

  // BT-2: 그룹 선택, Shift로 그룹 더하기. 병과에 맞지 않으면 이유를, 일부만 되면 "N개 중 M개만"
  await group(page, INF).click();
  await expect(selection(page).getByRole("heading", { name: t.many(3) })).toBeVisible();
  await page.keyboard.press("f");
  await expect(panel(page).getByRole("alert")).toHaveText(t.blocked.fire);
  await expect(panel(page).getByText(t.aim.fire)).toHaveCount(0);
  await group(page, DIRECT).click({ modifiers: ["Shift"] });
  await expect(selection(page).getByRole("heading", { name: /^여러 부대 선택 \d+개$/ })).toBeVisible();
  await page.keyboard.press("f");
  await expect(panel(page).getByRole("alert")).toHaveText(new RegExp(`^\\d+개 중 \\d+개만 — ${t.blocked.fire}$`));
  await expect(panel(page).getByText(t.aim.fire)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(panel(page).getByText(t.aim.fire)).toHaveCount(0);
});

test("BT-1, BT-2: a move to several units spreads them over the hexes around the target after the 1 s delay", async ({ page }) => {
  await openPaused(page);
  await group(page, INF).click();
  await panel(page).getByRole("button", { name: new RegExp(`^${ko.map.command.move}`) }).click();
  await expect(panel(page).getByText(t.aim.move)).toBeVisible();
  await clickHex(page, { q: 21, r: 12 });
  await expect(pending(page).getByText(t.noPending)).toBeVisible({ timeout: 5_000 });
  const dests = new Set<string>();
  for (const name of await only(page, /만 고르기$/).allTextContents()) {
    await group(page, INF).click();
    await only(page, new RegExp(`^${name}만 고르기$`)).click();
    await expect(selection(page).getByText(new RegExp(`^${t.current} ${t.orders.move} \\(\\d+,\\d+\\)$`))).toBeVisible();
    dests.add((await selection(page).getByText(new RegExp(`^${t.current}`)).innerText()).replace(/^.*\(/, ""));
  }
  expect(dests.size).toBe(3);
});

test("BT-1, BT-4: one unit shows branch, strength and morale, and takes stop, attack, patrol and fire orders", async ({ page }) => {
  await openPaused(page);

  // BT-4: 한 부대의 병과·병력·사기, 표지 라벨 단계
  const pos = await pick(page, INF, /대대만 고르기$/);
  await expect(selection(page).getByText(ko.map.branch.inf, { exact: false })).toBeVisible();
  for (const dt of [t.strength, t.morale, t.entrench]) await expect(selection(page).getByRole("term").filter({ hasText: dt })).toBeVisible();
  const labels = page.getByRole("group", { name: ko.map.labels.title });
  await expect(labels.getByRole("button", { name: ko.map.labels.summary })).toHaveAttribute("aria-pressed", "true");
  await labels.getByRole("button", { name: ko.map.labels.detail }).click();
  await expect(labels.getByRole("button", { name: ko.map.labels.detail })).toHaveAttribute("aria-pressed", "true");

  // 정지(S): 대상 없이 바로 보낸다
  await page.keyboard.press("s");
  await expect(selection(page).getByText(`${t.current} ${t.orders.hold}`)).toBeVisible({ timeout: 5_000 });

  // 공격(A): 빈 칸을 누르면 적 표지를 고르라고 알린다
  await page.keyboard.press("a");
  await expect(panel(page).getByText(t.aim.attack)).toBeVisible();
  await clickHex(page, { q: pos.q, r: Math.min(MAP.height - 1, pos.r + 6) });
  await expect(panel(page).getByRole("alert")).toHaveText(t.attackNeedsEnemy);

  // 정찰대 파견(R): 보병은 4칸 안
  await page.keyboard.press("r");
  await clickHex(page, { q: pos.q, r: pos.r + 2 });
  await expect(selection(page).getByText(t.patrolOut, { exact: false })).toBeVisible({ timeout: 5_000 });

  // 사격 요청(F): 포병 집중 사격
  const gun = await pick(page, DIRECT, /^포병대대\(M3\)만 고르기$/);
  await page.keyboard.press("f");
  await clickHex(page, { q: gun.q, r: gun.r + 5 });
  await expect(selection(page).getByText(new RegExp(`^${t.current} ${t.orders.fire} \\(${gun.q},${gun.r + 5}\\)$`))).toBeVisible({ timeout: 5_000 });
});

test("BT-1, BT-3: no enemy mark until my units detect one; a unit attacks an enemy mark by A and click or by right-click, and a right-click on an empty hex moves it", async ({ page }) => {
  await page.clock.install();
  await open(page, "/battle");
  // BT-3: 적 부대는 지도에 있지만 아군이 포착하기 전에는 화면이 받은 표지가 없다. 아래에서 다가가면 생긴다
  expect(await contactHexes(page)).toEqual([]);
  // 보병연대 셋을 가운데로 보내고 ×10에서 시계를 1초씩 넘겨 적 표지가 보이면 멈춘다(부하와 무관하게 같은 판)
  await group(page, INF).click();
  for (const g of ["제12연대", "제15연대"]) await group(page, g).click({ modifiers: ["Shift"] });
  await page.keyboard.press("m");
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 5_000);
  await clickHex(page, { q: 22, r: 13 });
  await page.keyboard.press("4");
  await expect(page.getByRole("group", { name: t.pace }).getByRole("button", { name: t.speed(10), exact: true })).toHaveAttribute("aria-pressed", "true");
  for (let s = 0; s < 15 && (await contactHexes(page)).length === 0; s++) await page.clock.fastForward(1_000);
  await page.keyboard.press("Space");
  await expect(page.getByRole("group", { name: t.pace }).getByRole("button", { name: t.pause })).toHaveAttribute("aria-pressed", "true");
  const [enemy] = await contactHexes(page);
  expect(enemy).toBeDefined();
  const attacking = new RegExp(`^${t.current} ${t.orders.attack}$`);

  // 공격(A) 다음 적 표지 좌클릭
  await pick(page, "제15연대", /대대만 고르기$/);
  await page.keyboard.press("a");
  await expect(panel(page).getByText(t.aim.attack)).toBeVisible();
  await clickHex(page, enemy);
  await page.clock.fastForward(1_500);
  await expect(selection(page).getByText(attacking)).toBeVisible();

  // 고른 부대로 적 표지 우클릭
  await group(page, "제12연대").click();
  await only(page, /대대만 고르기$/).nth(1).click();
  await clickHex(page, enemy, "right");
  await page.clock.fastForward(1_500);
  await expect(selection(page).getByText(attacking)).toBeVisible();

  // 빈 칸 우클릭은 이동
  const pos = await pick(page, DIRECT, /^공병대.*만 고르기$/);
  const to = { q: pos.q, r: pos.r + 2 };
  await clickHex(page, to, "right");
  await page.clock.fastForward(1_500);
  await expect(selection(page).getByText(`${t.current} ${t.orders.move} ${t.at(to.q, to.r)}`)).toBeVisible();
  await expect(panel(page).getByText(/명령이 반영되지 못했다/)).toHaveCount(0);
});

test("versus: no pace buttons, a fixed-pace badge, and Space or number keys only show a notice", async ({ page }) => {
  await open(page, "/battle?match=versus");
  await expect(status(page).getByText(t.fixed(1))).toBeVisible();
  await expect(page.getByRole("group", { name: t.pace })).toHaveCount(0);
  await expect(status(page).getByText(`${ko.lobby.kinds.friendly} · ${t.opponent("다부동")}`)).toBeVisible();
  await page.keyboard.press("Space");
  await expect(toast(page, t.fixedPause)).toBeVisible();
  await page.keyboard.press("2");
  await expect(toast(page, t.fixedSpeed)).toBeVisible();
  await expect(status(page).getByText(t.fixed(1))).toBeVisible();
});

test("AI-3: ordering a unit the built-in AI commands takes it into manual, and it can be handed back", async ({ page }) => {
  await open(page, "/battle?match=versus");
  const ai = t.setupModes.builtin;
  await group(page, INF).click();
  await expect(selection(page).getByText(t.aiCommand(ai))).toBeVisible();
  await page.keyboard.press("s");
  await expect(toast(page, t.toManualToast(3))).toBeVisible();
  await expect(selection(page).getByText(t.manualMark, { exact: true })).toBeVisible({ timeout: 5_000 });
  await selection(page).getByRole("button", { name: t.toAi(ai) }).click();
  await expect(selection(page).getByText(t.aiCommand(ai))).toBeVisible({ timeout: 5_000 });
  await expect(selection(page).getByRole("button", { name: t.toAi(ai) })).toHaveCount(0);
});

test("score shows the total, and hovering splits it into objectives and enemy losses", async ({ page }) => {
  await open(page, "/battle");
  const score = status(page).getByText(/^아군 \d+ : \d+ 적$/);
  await expect(page.getByRole("tooltip")).toBeHidden();
  await score.hover();
  await expect(page.getByRole("tooltip")).toContainText(/아군: 목표 점유 \d+ \+ 상대 손실 \d+/);
  await expect(page.getByRole("tooltip")).toContainText(/적: 목표 점유 \d+ \+ 상대 손실 \d+/);
});

// 수용 기준 2·4: 지연 3초에서 보낸 명령은 3초 동안 명령 대기에 막대로 남고, 한 번만 반영된다.
// 가짜 서버는 페이지 안에서 Date.now로 돈다: 시계를 멈추고 직접 넘겨 부하와 무관하게 잰다.
test("with a 3 s delay commands wait 3 s in the queue, then apply once and leave the queue", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("dcp.dev.delaySec", "3"));
  await page.clock.install();
  await openPaused(page);
  await group(page, INF).click();
  await page.keyboard.press("m");
  await expect(panel(page).getByText(t.aim.move)).toBeVisible();
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 5_000); // 넉넉히 앞: 부하로 늦어도 과거가 되지 않게(게임은 멈춰 있다)
  await clickHex(page, { q: 21, r: 12 });
  const bars = pending(page).getByRole("progressbar");
  await expect(bars).toHaveCount(3);
  await expect(page.getByText(t.queued(3))).toBeVisible();
  await page.clock.fastForward(2_000);
  await expect(bars).toHaveCount(3);
  await expect(pending(page).getByText(/^[01]\.\d초$/)).toHaveCount(3);
  await page.clock.fastForward(2_000); // 앞으로 건너뛰면 밀린 폴링이 한 번 돈다: 반영 시각이 지난 뒤의 sync
  await expect(pending(page).getByText(t.noPending)).toBeVisible();
  await expect(page.getByText(t.queued(0))).toBeVisible();
  for (const name of await only(page, /만 고르기$/).allTextContents()) {
    await group(page, INF).click();
    await only(page, new RegExp(`^${name}만 고르기$`)).click();
    await expect(selection(page).getByText(new RegExp(`^${t.current} ${t.orders.move} `))).toBeVisible();
  }
  await expect(panel(page).getByText(/명령이 반영되지 못했다/)).toHaveCount(0);
});

test("resigning asks first, by keyboard too: the battle waits while it asks, goes on when cancelled, and is a loss once confirmed", async ({ page }) => {
  const r = t.resign;
  await open(page, "/battle");
  const pause = status(page).getByRole("button", { name: t.pause });
  const opener = status(page).getByRole("button", { name: r.open, exact: true });
  const dialog = page.getByRole("dialog", { name: r.title });
  await opener.focus();
  await page.keyboard.press("Enter");
  await expect(dialog.getByText(r.text)).toBeVisible();
  await expect(pause).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(opener).toBeFocused();
  await expect(pause).toHaveAttribute("aria-pressed", "false");

  await page.keyboard.press("Enter");
  await page.keyboard.press("Tab");
  await expect(dialog.getByRole("button", { name: r.confirm })).toBeFocused();
  await page.keyboard.press("Enter");
  await page.getByRole("link", { name: t.toResult }).click();
  await expect(page.getByText(new RegExp(`· ${ko.result.endReasons.resign}$`))).toBeVisible();
});
