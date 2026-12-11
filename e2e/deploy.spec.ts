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

test("OR-4: when my five minutes run out the server places my units and the screen shows that", async ({ page }) => {
  await page.clock.install();
  await page.goto("/battle?match=deploy-def");
  await expect(page.getByText(t.myTurn)).toBeVisible();
  await clickHex(page, { q: 38, r: 10 });
  await expect(placed(page)).toHaveCount(1);

  await page.clock.fastForward("05:01");
  await expect(page.getByText(t.theirTurn)).toBeVisible();
  await expect(side(page).getByRole("status")).toHaveText(t.notices.auto);
  await expect(remaining(page)).toHaveText(/^[45]:\d\d$/); // 이제 상대의 5분
  await expect(page.getByRole("button", { name: t.submit })).toHaveCount(0);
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
