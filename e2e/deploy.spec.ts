import { expect, test, type Page } from "@playwright/test";
import type { Hex } from "@/api";
import { center, mapSize } from "@/components/map/hex";
import { ko } from "@/messages/ko";

const t = ko.deploy;
const l = ko.lobby;

// 다부동 지도 44×30과 배치 구역(엔진 규칙: 공격측 r ≤ 3, 방어측 r ≥ 7, 바다·강 제외) — src/api/fake/data.ts. 화면은 구역을 sync에서만 받는다
// 국군 보병연대 하나 = 사단 본부·대대 셋. 고른 칸은 평지·구릉이다(산지는 차량 부대가 못 선다)
const MAP = { width: 44, height: 30 };
const h1 = (page: Page) => page.getByRole("heading", { level: 1 });
const side = (page: Page) => page.getByRole("complementary");
const unplaced = (page: Page) => page.getByRole("region", { name: t.unplaced }).getByRole("listitem");
const placed = (page: Page) => page.getByRole("region", { name: t.placed }).getByRole("listitem");
const remaining = (page: Page) => page.getByLabel(t.remaining);

// 지도는 처음에 전체가 보이게 맞춰진다(scene.fit): 그 카메라로 칸 중심의 캔버스 좌표를 구한다
async function clickHex(page: Page, hex: Hex) {
  const canvas = page.getByRole("img", { name: ko.map.label }).locator("canvas");
  await expect(canvas).toBeVisible({ timeout: 15_000 });
  const box = (await canvas.boundingBox())!;
  const { w, h } = mapSize(MAP.width, MAP.height);
  const s = Math.min(5, Math.max(0.6, Math.min(box.width / w, box.height / h)));
  const p = center(hex);
  await canvas.click({ position: { x: p.x * s + (box.width - w * s) / 2, y: p.y * s + (box.height - h * s) / 2 } });
}

// 한 사람 방 → 편성 → /battle?match= 로 클라이언트 이동만으로 잇는다(문서를 다시 열면 가짜 서버가 처음으로 돌아간다)
async function soloToDeploy(page: Page, sides: "host_attacker" | "host_defender") {
  await page.goto("/lobby");
  await page.getByRole("radio", { name: new RegExp(`^${l.kinds.solo}`) }).check();
  await page.getByLabel(l.sides).selectOption({ label: l.sideOptions[sides] });
  await page.getByRole("button", { name: l.create, exact: true }).click();
  await page.getByRole("button", { name: l.room.setReady, exact: true }).click();
  await expect(page).toHaveURL(/\/army\?match=/);
  await page.getByRole("button", { name: ko.army.more("보병연대 (3개 대대)") }).click();
  await page.getByRole("button", { name: ko.army.submit }).click();
  await expect(page).toHaveURL(/\/battle\?match=[^&]+$/);
}

test("OR-3: the defender places, moves and takes back units only inside its zone, then confirms", async ({ page }) => {
  test.slow(); // 로비·편성을 거쳐 오고, 가짜 서버는 호출마다 1초 늦게 답한다
  await soloToDeploy(page, "host_defender");
  await expect(h1(page)).toHaveText(t.sideTitle(t.sides.defender));
  await expect(page.getByText(t.myTurn)).toBeVisible();
  await expect(side(page).getByText(t.defenderNote)).toBeVisible();
  await expect(remaining(page)).toHaveText(/^[45]:\d\d$/);
  await expect(unplaced(page)).toHaveCount(4);

  await clickHex(page, { q: 20, r: 5 });
  await expect(side(page).getByRole("alert")).toHaveText(t.errors.out_of_zone);
  await expect(unplaced(page)).toHaveCount(4);

  const [a, b] = [{ q: 20, r: 20 }, { q: 22, r: 20 }];
  await clickHex(page, a); // 고른 것이 없으면 남은 부대의 첫째를 놓는다
  await expect(placed(page)).toHaveText([`제1보병사단 본부 ${t.at(a.q, a.r)}${t.takeBack}`]);
  await expect(side(page).getByRole("alert")).toHaveCount(0);

  await placed(page).getByRole("button", { name: /제1보병사단 본부 \(/ }).click();
  await expect(side(page).getByText(t.picked("제1보병사단 본부"))).toBeVisible();
  await clickHex(page, b);
  await expect(placed(page)).toHaveText([`제1보병사단 본부 ${t.at(b.q, b.r)}${t.takeBack}`]);

  await page.getByRole("button", { name: `제1보병사단 본부 ${t.takeBack}` }).click();
  await expect(placed(page)).toHaveCount(0);
  await expect(unplaced(page)).toHaveCount(4);

  await unplaced(page).getByRole("button", { name: "제11연대 2대대" }).click();
  await clickHex(page, a);
  await expect(placed(page)).toHaveText([`제11연대 2대대 ${t.at(a.q, a.r)}${t.takeBack}`]);
  await expect(side(page).getByText(t.leftAuto(3))).toBeVisible();
  // 내장 AI 공격측은 바로 배치하므로 확정하면 전투 단계다
  await page.getByRole("button", { name: t.submit }).click();
  await expect(h1(page)).toHaveText(ko.battle.title);
});

test("OR-3: against a human defender the attacker waits, and its turn opens after the defender's", async ({ page }) => {
  await page.clock.install();
  await page.goto("/battle?match=deploy-atk");
  await expect(h1(page)).toHaveText(t.sideTitle(t.sides.attacker));
  await expect(page.getByText(t.theirTurn)).toBeVisible();
  await expect(side(page).getByText(t.waitNote)).toBeVisible();
  await expect(page.getByRole("button", { name: t.submit })).toHaveCount(0);
  await expect(page.getByRole("region", { name: t.unplaced })).toHaveCount(0);

  // OR-4: 방어측 5분이 지나면 서버가 방어측을 자동 배치하고 공격측 차례가 열린다
  await page.clock.fastForward("05:01");
  await expect(page.getByText(t.myTurn)).toBeVisible();
  await expect(remaining(page)).toHaveText(/^[45]:\d\d$/);
  await expect(unplaced(page)).toHaveCount(5);
  await expect(side(page).getByText(t.defenderNote)).toHaveCount(0);
  await clickHex(page, { q: 2, r: 2 });
  await expect(placed(page)).toHaveCount(1);
  await page.getByRole("button", { name: t.submit }).click();
  await expect(h1(page)).toHaveText(ko.battle.title);
});

// 전투 화면에서 부대 하나를 골라 패널의 칸을 읽는다
async function battleHex(page: Page, group: string, unit: string): Promise<Hex> {
  const panel = page.getByRole("complementary", { name: ko.battle.panel });
  await panel.getByRole("group", { name: ko.battle.groups }).getByRole("button", { name: group, exact: true }).click();
  await panel.getByRole("button", { name: ko.battle.onlyThis(unit), exact: true }).click();
  const selection = panel.getByRole("region", { name: ko.battle.selection });
  await expect(selection.getByRole("heading", { name: unit, exact: true })).toBeVisible();
  const m = (await selection.innerText()).match(/\((\d+),(\d+)\)/)!;
  return { q: Number(m[1]), r: Number(m[2]) };
}

test("OR-4: when my five minutes run out the units I placed stay on their hexes and only the rest are placed by the server", async ({ page }) => {
  test.slow(); // 배치에서 전투 화면까지 간다
  await page.clock.install();
  await page.goto("/battle?match=deploy-def");
  await expect(page.getByText(t.myTurn)).toBeVisible();
  // 북한군 보병연대 하나와 포병: 사단 본부, 대대 셋, 포병. 확정하지 않는다
  const names = await unplaced(page).allTextContents();
  expect(names).toHaveLength(5);
  const [hq, first, second, third, guns] = names;
  const [kept, before, moved, taken] = [{ q: 38, r: 10 }, { q: 20, r: 20 }, { q: 22, r: 20 }, { q: 24, r: 20 }];
  await clickHex(page, kept);
  await expect(placed(page)).toHaveCount(1);
  await clickHex(page, before);
  await expect(placed(page)).toHaveCount(2);
  await clickHex(page, taken);
  await expect(placed(page)).toHaveCount(3);
  await placed(page).getByRole("button", { name: `${first} ${t.at(before.q, before.r)}` }).click();
  await clickHex(page, moved);
  await page.getByRole("button", { name: `${second} ${t.takeBack}` }).click();
  await expect(placed(page)).toHaveText([`${hq} ${t.at(kept.q, kept.r)}${t.takeBack}`, `${first} ${t.at(moved.q, moved.r)}${t.takeBack}`]);

  await page.clock.fastForward("05:01");
  await expect(page.getByText(t.theirTurn)).toBeVisible();
  await expect(side(page).getByRole("status")).toHaveText(t.notices.auto);
  await expect(remaining(page)).toHaveText(/^[45]:\d\d$/); // 이제 상대의 5분
  await expect(page.getByRole("button", { name: t.submit })).toHaveCount(0);

  // 상대의 5분도 지나면 전투다. 명령하지 않은 부대는 배치한 칸에 그대로 있다
  await page.clock.fastForward("05:01");
  await expect(h1(page)).toHaveText(ko.battle.title);
  const regiment = first.replace(/ 1대대$/, "");
  const at = {
    hq: await battleHex(page, ko.battle.noGroup, hq),
    first: await battleHex(page, regiment, first),
    second: await battleHex(page, regiment, second),
    third: await battleHex(page, regiment, third),
    guns: await battleHex(page, ko.battle.noGroup, guns),
  };
  expect({ hq: at.hq, first: at.first }).toEqual({ hq: kept, first: moved });
  expect(at.second).not.toEqual(taken); // 뺀 부대는 자동 배치 대상
  expect(new Set(Object.values(at).map((h) => `${h.q},${h.r}`)).size).toBe(5);
});

test("placing every unit without confirming, then reopening the screen, leaves my placement editable and confirmable", async ({ page }) => {
  await page.goto("/battle?match=deploy-def");
  await expect(page.getByText(t.myTurn)).toBeVisible();
  const names = await unplaced(page).allTextContents();
  const hexes = names.map((_, i) => ({ q: 24 - 2 * i, r: 20 })); // 마지막인 포병이 평지(16, 20)에 선다
  for (const [i, hex] of hexes.entries()) {
    await clickHex(page, hex);
    await expect(placed(page)).toHaveCount(i + 1);
  }
  const all = names.map((name, i) => `${name} ${t.at(hexes[i].q, hexes[i].r)}${t.takeBack}`);

  // 탭에 돌아오면 다시 읽는다
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect(placed(page)).toHaveText(all);
  await expect(side(page).getByRole("status")).toHaveCount(0);

  // 다른 화면에 갔다가 뒤로 와도 놓은 자리가 그대로다
  await page.getByRole("navigation", { name: ko.nav.label }).getByRole("link", { name: l.title, exact: true }).click();
  await expect(h1(page)).toHaveText(l.title);
  await page.goBack();
  await expect(page.getByText(t.myTurn)).toBeVisible();
  await expect(placed(page)).toHaveText(all);
  await expect(side(page).getByRole("status")).toHaveCount(0);

  await page.getByRole("button", { name: `${names[0]} ${t.takeBack}` }).click();
  await expect(unplaced(page)).toHaveText([names[0]]);
  await page.getByRole("button", { name: t.submit }).click();
  await expect(page.getByText(t.theirTurn)).toBeVisible();
  await expect(side(page).getByRole("status")).toHaveText(t.notices.submitted);
});

test("a hex the unit cannot enter is refused with a reason and the unit goes back, without losing later placements", async ({ page }) => {
  await page.goto("/battle?match=deploy-def");
  await expect(page.getByText(t.myTurn)).toBeVisible();
  const [hq, first, , , guns] = await unplaced(page).allTextContents();
  await clickHex(page, { q: 38, r: 10 });
  await expect(placed(page)).toHaveCount(1);
  await unplaced(page).getByRole("button", { name: guns }).click();
  await clickHex(page, { q: 24, r: 7 }); // 구역 안의 산지: 차량 부대는 못 선다
  await expect(side(page).getByRole("alert")).toHaveText(t.errors.out_of_zone);
  const only = `${hq} ${t.at(38, 10)}${t.takeBack}`;
  await expect(placed(page)).toHaveText([only]);

  await clickHex(page, { q: 20, r: 20 });
  const both = [only, `${first} ${t.at(20, 20)}${t.takeBack}`];
  await expect(placed(page)).toHaveText(both);
  await expect(side(page).getByRole("alert")).toHaveCount(0);
  await page.getByRole("navigation", { name: ko.nav.label }).getByRole("link", { name: l.title, exact: true }).click();
  await expect(h1(page)).toHaveText(l.title);
  await page.goBack();
  await expect(placed(page)).toHaveText(both);
});

test("OR-3: after confirming, the defender waits for the attacker with its own placement shown", async ({ page }) => {
  await page.goto("/battle?match=deploy-def");
  await expect(page.getByText(t.myTurn)).toBeVisible();
  await clickHex(page, { q: 38, r: 10 });
  await expect(placed(page)).toHaveCount(1);
  await page.getByRole("button", { name: t.submit }).click();
  await expect(page.getByText(t.theirTurn)).toBeVisible();
  await expect(side(page).getByRole("status")).toHaveText(t.notices.submitted);
  await expect(side(page).getByText(t.waitNote)).toBeVisible();
  await expect(page.getByRole("button", { name: t.submit })).toHaveCount(0);
});

// 34: 편성을 내고 상대가 아직이면 전투 화면 자리에서 상대를 기다린다고 알리고 로비로 돌아갈 길을 준다
test("after submitting my loadout while the opponent has not, the match screen says it is waiting and links back to the lobby", async ({ page }) => {
  await page.goto("/lobby");
  await page.getByRole("tab", { name: l.tabs.open }).click();
  await page.getByRole("button", { name: `백마고지 ${l.join}` }).click();
  await page.getByRole("button", { name: l.room.setReady, exact: true }).click();
  await expect(page).toHaveURL(/\/army\?match=/);
  await page.getByRole("button", { name: ko.army.more("보병연대 (3개 대대)") }).click();
  await page.getByRole("button", { name: ko.army.submit }).click();
  await expect(page).toHaveURL(/\/battle\?match=[^&]+$/);
  await expect(page.getByRole("status")).toHaveText(t.wait.opponent);
  await page.getByRole("link", { name: t.wait.lobby }).click();
  await expect(h1(page)).toHaveText(l.title);
});

// #66: 자동 매칭의 상대(seed 대기열 사용자)는 편성을 내지 않는다
async function waitForOpponent(page: Page) {
  await page.goto("/lobby");
  await page.getByRole("button", { name: l.auto.enter }).click();
  await expect(page).toHaveURL(/\/army\?match=/);
  await page.getByRole("button", { name: ko.army.more("보병연대 (3개 대대)") }).click();
  await page.getByRole("button", { name: ko.army.submit }).click();
  await expect(page).toHaveURL(/\/battle\?match=[^&]+$/);
  await expect(page.getByRole("status")).toHaveText(t.wait.opponent);
  await expect(page.getByRole("timer", { name: t.remaining })).toHaveText(/^[45]:\d\d$/);
}

test("an opponent who never submits: after five minutes the waiting screen says the match is void, its result shows no verdict, and I can queue again", async ({ page }) => {
  await page.clock.install();
  await waitForOpponent(page);
  const matchId = new URL(page.url()).searchParams.get("match")!;
  await page.clock.fastForward("05:01");
  await expect(page.getByRole("status")).toHaveText(t.loadout.voided);

  await page.evaluate((u) => (window as unknown as { next: { router: { push: (u: string) => void } } }).next.router.push(u), `/result?match=${matchId}`);
  await expect(page.getByText(ko.result.endReasons.void, { exact: true })).toBeVisible();
  await expect(page.getByText(ko.result.voidReason)).toBeVisible();
  await expect(page.getByRole("list", { name: ko.result.verdictScale })).toHaveCount(0);
  await expect(page.getByRole("table")).toHaveCount(0);

  await page.getByRole("link", { name: ko.result.toLobby }).click();
  await page.getByRole("button", { name: l.auto.enter }).click();
  await expect(page.getByRole("status").filter({ hasText: l.auto.waiting })).toBeVisible();
});

test("leaving from the waiting screen goes back to the lobby, where I can queue again", async ({ page }) => {
  await waitForOpponent(page);
  await page.getByRole("button", { name: t.loadout.leave }).click();
  await expect(page).toHaveURL("/lobby");
  await page.getByRole("button", { name: l.auto.enter }).click();
  await expect(page.getByRole("status").filter({ hasText: l.auto.waiting })).toBeVisible();
});
