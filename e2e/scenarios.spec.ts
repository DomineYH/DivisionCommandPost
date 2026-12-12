import { expect, test, type Page } from "@playwright/test";
import type { Hex } from "@/api";
import { center, mapSize } from "@/components/map/hex";
import { ko } from "@/messages/ko";

// PRD 2장 대표 시나리오 6개(#36). 화면과 가짜 서버로 갈 수 있는 단계까지만 단언한다. 못 가는 단계(두 번째 사용자, 서버의 순위 반영,
// 리플레이 공유)는 docs/checks/m1.md의 「미통과」로 남긴다. 2인 대전의 나머지 단계는 seed의 duel(상대가 편성을 먼저 낸 순위전)로 잇는다.
// 한 문서 안에서만 가짜 서버가 이어진다: 흐름 안에서는 클라이언트 이동만 쓰고, page.goto는 seed 상태에서 새로 시작할 때만 쓴다.
// 경기 시계는 page.clock으로 넘긴다(부하와 무관하게 전투가 같은 판으로 끝난다). 끝까지 넘기면 첫 sync가 36시간을 따라잡느라 몇 초 걸린다.
const l = ko.lobby;
const a = ko.army;
const d = ko.deploy;
const b = ko.battle;
const r = ko.result;
const k = ko.account.keys;
const REG = "보병연대 (3개 대대)"; // 국군 보병연대: 제11연대 대대 셋과 사단 본부
const MAP = { width: 44, height: 30 }; // 다부동(로비의 첫 전장, seed 경기의 전장)
const BUSY = { timeout: 30_000 };

test.use({ permissions: ["clipboard-read", "clipboard-write"] });
test.beforeEach(() => test.slow());

const h1 = (page: Page) => page.getByRole("heading", { level: 1 });
const nav = (page: Page, name: string) => page.getByRole("navigation", { name: ko.nav.label }).getByRole("link", { name, exact: true }).click();
const panel = (page: Page) => page.getByRole("complementary", { name: b.panel });
const status = (page: Page) => page.getByRole("region", { name: b.status });
const pending = (page: Page) => panel(page).getByRole("region", { name: b.pending });
const selection = (page: Page) => panel(page).getByRole("region", { name: b.selection });
const group = (page: Page, name: string) => panel(page).getByRole("group", { name: b.groups }).getByRole("button", { name, exact: true });
// 편성을 내고 상대를 기다린다(34): 대기 안내와 로비로 가는 길
const notYet = async (page: Page) => {
  await expect(page.getByRole("status").filter({ hasText: d.wait.opponent })).toBeVisible();
  await expect(page.getByRole("link", { name: d.wait.lobby })).toBeVisible();
};

// 클라이언트 이동(command.spec.ts와 같다): 새로 고치면 가짜 서버가 다시 seed된다
const go = (page: Page, url: string) =>
  page.evaluate((u) => (window as unknown as { next: { router: { push: (u: string) => void } } }).next.router.push(u), url);

// 지도는 처음에 전체가 보이게 맞춰진다(scene.fit): 그 카메라로 칸 중심의 캔버스 좌표를 구한다(deploy.spec.ts와 같다)
async function clickHex(page: Page, hex: Hex) {
  const canvas = page.getByRole("img", { name: ko.map.label }).locator("canvas");
  await expect(canvas).toBeVisible({ timeout: 15_000 });
  const box = (await canvas.boundingBox())!;
  const { w, h } = mapSize(MAP.width, MAP.height);
  const s = Math.min(5, Math.max(0.6, Math.min(box.width / w, box.height / h)));
  const p = center(hex);
  await canvas.click({ position: { x: p.x * s + (box.width - w * s) / 2, y: p.y * s + (box.height - h * s) / 2 } });
}

async function registerKey(page: Page) {
  await page.goto("/settings");
  const row = page.getByRole("table", { name: k.caption }).getByRole("row").filter({ has: page.getByRole("rowheader", { name: k.providers.anthropic, exact: true }) });
  await row.getByRole("button", { name: k.register }).click();
  await page.getByLabel(`${k.providers.anthropic} ${k.inputLabel}`).fill("sk-ant-e2e-scenario-0123456789");
  await row.getByRole("button", { name: k.save }).click();
  await expect(row).toContainText(k.registered);
}

async function createRoom(page: Page, o: { kind: keyof typeof l.kinds; speed: string; sides: keyof typeof l.sideOptions }) {
  await page.getByRole("radio", { name: new RegExp(`^${l.kinds[o.kind]}`) }).check();
  await page.getByLabel(l.speed).selectOption(o.speed);
  await page.getByLabel(l.sides).selectOption({ label: l.sideOptions[o.sides] });
  await page.getByRole("button", { name: l.create, exact: true }).click();
  await expect(h1(page)).toHaveText(l.room.title);
}

async function buyAndSubmit(page: Page) {
  await expect(h1(page)).toHaveText(a.title);
  await page.getByRole("button", { name: a.more(REG) }).click();
  await page.getByRole("button", { name: a.submit }).click();
  await expect(page).toHaveURL(/\/battle\?match=[^&]+$/);
}

// 내 배치 차례: 한 부대를 놓고 확정한다(나머지는 서버가 자동 배치)
async function deployOne(page: Page, side: "attacker" | "defender", hex: Hex) {
  await expect(h1(page)).toHaveText(d.sideTitle(d.sides[side]));
  await expect(page.getByText(d.myTurn)).toBeVisible();
  await clickHex(page, hex);
  await expect(page.getByRole("region", { name: d.placed }).getByRole("listitem")).toHaveCount(1);
  await page.getByRole("button", { name: d.submit }).click();
}

// 제11연대(대대 셋)를 옮긴다: 명령은 지연 동안 명령 대기에 남았다가 한 번 반영된다. 시계를 멈추고 넘겨 지연을 정확히 잰다
async function moveRegiment(page: Page, delay: number, to: Hex) {
  await group(page, "제11연대").click();
  await page.keyboard.press("m");
  await expect(panel(page).getByText(b.aim.move)).toBeVisible();
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 5_000);
  await clickHex(page, to);
  await expect(pending(page).getByRole("progressbar")).toHaveCount(3);
  await page.clock.fastForward(delay * 1000 - 500);
  await expect(pending(page).getByRole("progressbar")).toHaveCount(3);
  await page.clock.fastForward(1_500);
  await expect(pending(page).getByText(b.noPending)).toBeVisible();
  await panel(page).getByRole("button", { name: /만 고르기$/ }).first().click();
  await expect(selection(page).getByText(new RegExp(`^${b.current} ${b.orders.move} `))).toBeVisible();
  await expect(panel(page).getByText(/명령이 반영되지 못했다/)).toHaveCount(0);
}

// 남은 게임 시간을 넘겨 전투를 끝내고 결과 화면으로 간다
async function playOut(page: Page, ms: number) {
  await page.clock.fastForward(ms);
  await expect(page.getByText(b.ended)).toBeVisible(BUSY);
  await page.getByRole("link", { name: b.toResult }).click();
  await expect(h1(page)).toHaveText(r.title);
  await expect(page.getByRole("list", { name: r.verdictScale }).locator("[aria-current]")).toHaveCount(1);
}

const standing = (page: Page) => page.getByRole("region", { name: r.standing });

async function expectStanding(page: Page, board: keyof typeof ko.leaderboard.boards) {
  await expect(standing(page)).toContainText(ko.leaderboard.boards[board]);
  await expect(standing(page)).toContainText(/\+\d/);
}

for (const delay of [1, 3] as const) {
  test.describe(`delay ${delay}s`, () => {
    test.beforeEach(({ page }) => page.addInitScript((sec) => localStorage.setItem("dcp.dev.delaySec", sec), String(delay)));

    test.describe("signed out", () => {
      test.use({ storageState: { cookies: [], origins: [] } });

      test(`scenario 1 solo practice: sign in → map and faction → buy within credits → fight the built-in AI → result on the vs-built-in board (delay ${delay}s)`, async ({ page }) => {
        await page.clock.install();
        await test.step("로그인", async () => {
          await page.goto("/");
          await page.getByRole("button", { name: ko.account.signIn.google }).click();
          await page.getByLabel(ko.account.name.label).fill("낙동강");
          await page.getByRole("button", { name: ko.account.name.save }).click();
          await expect(h1(page)).toHaveText(l.title);
        });
        await test.step("전장과 공방을 고른 혼자 연습 방", async () => {
          await page.getByLabel(l.map).selectOption({ label: "다부동" });
          await createRoom(page, { kind: "solo", speed: "2", sides: "host_attacker" });
          await expect(page.getByRole("region", { name: l.room.settings })).toContainText(`${l.kinds.solo} · ${l.boardOf} ${l.boards.vs_builtin}`);
          await page.getByRole("button", { name: l.room.setReady, exact: true }).click();
        });
        await test.step("진영을 고르고 크레딧으로 편성", async () => {
          await expect(h1(page)).toHaveText(a.title);
          await page.getByRole("radio", { name: /^국군/ }).check();
          await expect(page.getByLabel(a.remaining)).toHaveText("130");
          await page.getByRole("button", { name: a.more(REG) }).click();
          await expect(page.getByLabel(a.remaining)).toHaveText("112");
          await page.getByRole("button", { name: a.submit }).click();
        });
        await test.step("배치(내장 AI 방어측은 먼저 배치했다)", async () => {
          await deployOne(page, "attacker", { q: 2, r: 2 });
          await expect(h1(page)).toHaveText(b.title);
        });
        await test.step("내장 AI와 전투: 명령이 지연 뒤 반영되고, 배속을 바꾼다", async () => {
          await expect(status(page).getByText(b.vsBuiltin)).toBeVisible();
          await moveRegiment(page, delay, { q: 21, r: 12 });
          await page.keyboard.press("4");
          await expect(page.getByRole("group", { name: b.pace }).getByRole("button", { name: b.speed(10), exact: true })).toHaveAttribute("aria-pressed", "true");
        });
        await test.step("끝까지 진행 → 결과가 「사람 대 내장 AI」 포인트로", async () => {
          await playOut(page, 2160 * 100 + 5_000); // 36시간 × 100 ms(×10)
          await expect(page.getByText(`${r.builtinOpponent} · ${l.kinds.solo}`, { exact: false })).toBeVisible();
          await expectStanding(page, "vs_builtin");
        });
      });
    });

    test(`scenario 2 friends: a room with its speed → invite link → join by link → defender deploys, then the attacker → live battle → result on the human board (delay ${delay}s)`, async ({ page }) => {
      await page.clock.install();
      await test.step("방을 만들고 배속을 정해 초대 링크를 복사", async () => {
        await page.goto("/lobby");
        await createRoom(page, { kind: "ranked", speed: "5", sides: "host_attacker" });
        await expect(page.getByRole("region", { name: l.room.settings })).toContainText("×5");
        const invite = page.getByRole("region", { name: l.room.invite });
        const code = (await invite.locator("dd").first().textContent())!;
        await page.getByRole("button", { name: l.room.copyLink }).click();
        await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toMatch(new RegExp(`/lobby/join/${code}$`));
      });
      await test.step("초대 링크로 다른 방에 들어가 준비하면 편성이 열린다(상대는 seed 방장)", async () => {
        await nav(page, l.title);
        await page.getByRole("tab", { name: l.tabs.open }).click();
        const code = (await page.getByRole("row").filter({ hasText: "백마고지" }).getByRole("cell").nth(6).textContent())!;
        await go(page, `/lobby/join/${code}`);
        await expect(h1(page)).toHaveText(l.room.title);
        await page.getByRole("button", { name: l.room.setReady, exact: true }).click();
        await buyAndSubmit(page);
        // 상대(seed 사용자)는 편성을 내지 않는다: 두 사용자 흐름은 M4
        await notYet(page);
      });
      await test.step("상대가 편성을 먼저 낸 순위전(seed duel): 편성", async () => {
        await page.goto("/army?match=duel");
        await expect(page.getByText(a.sideTitle(a.sides.defender, l.kinds.ranked))).toBeVisible();
        await buyAndSubmit(page);
      });
      await test.step("방어측(나)이 먼저 배치하고, 이어서 공격측 차례", async () => {
        await deployOne(page, "defender", { q: 20, r: 20 });
        await expect(page.getByText(d.theirTurn)).toBeVisible();
        await expect(page.getByText(d.waitNote)).toBeVisible();
        await page.clock.fastForward("05:01"); // 상대는 배치하지 않는다: 5분이 지나면 서버가 자동 배치
        await expect(h1(page)).toHaveText(b.title);
      });
      await test.step("실시간 전투: 배속 고정, 명령이 지연 뒤 반영", async () => {
        await expect(status(page).getByText(b.fixed(5))).toBeVisible();
        await expect(status(page).getByText(b.opponent("철원1952"), { exact: false })).toBeVisible();
        await moveRegiment(page, delay, { q: 21, r: 12 });
      });
      await test.step("끝까지 진행 → 결과가 「사람 대 사람」 포인트로", async () => {
        await playOut(page, (2160 * 1000) / 5 + 5_000);
        await expect(page.getByText(`철원1952 · ${l.kinds.ranked}`, { exact: false })).toBeVisible();
        await expectStanding(page, "pvp");
      });
    });

    test(`scenario 3 auto matching: the queue pairs me and the server sets map and sides; the rest is scenario 2 (delay ${delay}s)`, async ({ page }) => {
      await page.goto("/lobby");
      await page.getByRole("button", { name: l.auto.enter }).click();
      await expect(page).toHaveURL(/\/army\?match=[^&]+$/);
      await expect(page.getByText(new RegExp(`^(${a.sides.attacker}|${a.sides.defender}).*${l.kinds.ranked}`))).toBeVisible();
      await expect(page.getByRole("radio", { name: new RegExp(`^${a.command.modes.external}`) })).toBeDisabled();
      await buyAndSubmit(page);
      // 상대(seed 대기열 사용자)는 편성을 내지 않는다: 이후 단계는 시나리오 2의 duel과 같다
      await notYet(page);
    });

    test(`scenario 4 AI practice: one user sets provider, model and effort for both sides → the server drives both → watch → not ranked (delay ${delay}s)`, async ({ page }) => {
      await page.clock.install();
      await test.step("키 등록", () => registerKey(page));
      await test.step("연습전 방", async () => {
        await nav(page, l.title);
        await createRoom(page, { kind: "practice", speed: "5", sides: "host_attacker" });
        await expect(page.getByRole("region", { name: l.room.settings })).toContainText(`${l.kinds.practice} · ${l.noBoard}`);
        await page.getByRole("button", { name: l.room.setReady, exact: true }).click();
      });
      for (const side of ["attacker", "defender"] as const)
        await test.step(`${side} 진영: 외부 AI의 제공사·모델·effort`, async () => {
          await expect(page.getByText(a.sideTitle(a.sides[side], l.kinds.practice))).toBeVisible();
          await expect(page.getByRole("radio", { name: new RegExp(`^${a.command.modes.external}`) })).toBeChecked();
          await page.getByLabel(a.command.provider).selectOption({ label: k.providers.anthropic });
          await page.getByLabel(a.command.model).selectOption({ label: side === "attacker" ? "Claude Opus 5.5" : "Claude Sonnet 5.5" });
          await page.getByLabel(a.command.effort).selectOption(side === "attacker" ? "high" : "low");
          await page.getByRole("button", { name: a.more(REG) }).click();
          await page.getByRole("button", { name: a.submit }).click();
        });
      await test.step("배치도 서버가 한다: 바로 전투를 관전", async () => {
        await expect(page).toHaveURL(/\/battle\?match=[^&]+$/);
        await expect(h1(page)).toHaveText(b.title);
        await expect(status(page).getByText(b.fixed(5))).toBeVisible();
        // 17: 배치 화면 없이 왔고, 서버가 놓은 내 부대가 부대 현황에 있다
        for (const side of ["attacker", "defender"] as const) await expect(page.getByRole("heading", { name: d.sideTitle(d.sides[side]) })).toHaveCount(0);
        await page.keyboard.press("u");
        const units = page.getByRole("region", { name: b.roster }).getByRole("table", { name: b.rosterView.table }).locator("tbody tr").filter({ has: page.getByRole("button") });
        await expect(units.first()).toBeVisible();
        await page.keyboard.press("u");
        await page.clock.fastForward(60_000); // 게임 300분: 구간 30분마다 외부 AI가 명령한다
        await status(page).getByRole("button", { name: b.aiLog }).click();
        const log = page.getByRole("dialog", { name: b.window.title }).getByRole("table", { name: b.aiLog });
        await expect(log.locator("tbody tr").first()).toBeVisible(BUSY);
        expect(await log.locator("tbody td:nth-child(2)").allInnerTexts()).toContain(b.window.commanders.external);
        await page.keyboard.press("Escape");
      });
      await test.step("끝까지 진행 → 순위에 넣지 않는다", async () => {
        await playOut(page, (2160 * 1000) / 5);
        await expect(standing(page)).toContainText(r.notRanked);
      });
    });

    test(`scenario 5 AI league: enter my AI with my key and settings → the server runs it → result on the AI league (delay ${delay}s)`, async ({ page }) => {
      await page.clock.install();
      await test.step("키 등록 → 리그전 방에 들어가 표준 편성과 외부 AI로 출전", async () => {
        await registerKey(page);
        await nav(page, l.title);
        await page.getByRole("tab", { name: l.tabs.open }).click();
        await page.getByRole("button", { name: `장진호 ${l.join}` }).click();
        await page.getByRole("button", { name: l.room.setReady, exact: true }).click();
        await expect(h1(page)).toHaveText(a.title);
        await expect(page.getByRole("region", { name: a.standardTitle })).toContainText(a.standardNote);
        await expect(page.getByRole("radio", { name: new RegExp(`^${a.command.modes.external}`) })).toBeChecked();
        await expect(page.getByLabel(a.command.interval, { exact: false })).toHaveValue("30");
        await page.getByRole("button", { name: a.submit }).click();
        await expect(page).toHaveURL(/\/battle\?match=[^&]+$/);
        // 상대(seed 사용자)는 출전하지 않는다: 서버가 두 사용자의 리그전을 잇는 것은 M5
        await notYet(page);
      });
      await test.step("진행 중인 리그전(seed league): 양측 외부 AI 기록", async () => {
        await page.goto("/battle?match=league");
        await expect(status(page).getByText(b.fixed(1))).toBeVisible({ timeout: 15_000 });
        await status(page).getByRole("button", { name: b.aiLog }).click();
        const log = page.getByRole("dialog", { name: b.window.title }).getByRole("table", { name: b.aiLog });
        await expect(log.locator("tbody tr").first()).toBeVisible(BUSY);
        expect(await log.locator("tbody td:nth-child(2)").allInnerTexts()).toContain(b.window.commanders.external);
        await page.keyboard.press("Escape");
      });
      await test.step("끝까지 진행 → 결과가 「AI 모델 리그」 포인트로", async () => {
        await playOut(page, 2160 * 1000);
        await expectStanding(page, "ai_league");
      });
    });

    test(`scenario 6 review: open an ended battle as a replay and switch between both sides' views (delay ${delay}s)`, async ({ page }) => {
      const t = ko.replay;
      await page.goto("/leaderboard");
      const mine = page.getByRole("region", { name: ko.leaderboard.mine });
      await mine.getByRole("table", { name: ko.leaderboard.pastMatches }).getByRole("row").filter({ hasText: "다부동" }).getByRole("link", { name: ko.leaderboard.open }).click();
      await expect(h1(page)).toHaveText(r.title);
      await page.getByRole("link", { name: r.replay }).click();
      await expect(h1(page)).toHaveText(t.title);
      const canvas = page.getByRole("img", { name: ko.map.label }).locator("canvas");
      await expect(canvas).toBeVisible({ timeout: 20_000 });
      const clock = page.locator("output").filter({ hasText: /분 \/ 180분$/ });
      await page.getByRole("group", { name: t.speed }).getByRole("button", { name: t.speedLabel(60) }).click();
      await page.getByRole("button", { name: t.play }).click();
      await expect.poll(async () => Number((await clock.textContent())!.split("분")[0])).toBeGreaterThan(0);
      await page.getByRole("button", { name: t.pause }).click();
      await page.getByRole("slider", { name: t.timeline }).fill("120");
      await expect(clock).toHaveText(t.clock(120, 180));

      const views = page.getByRole("group", { name: t.view });
      const shots: Buffer[] = [];
      for (const v of [t.views.mine, t.views.theirs]) {
        await views.getByRole("button", { name: v }).click();
        await expect(views.getByRole("button", { name: v })).toHaveAttribute("aria-pressed", "true");
        await page.waitForTimeout(300);
        shots.push(await canvas.screenshot());
      }
      expect(shots[0].equals(shots[1])).toBe(false);
      // 링크 공유(RK-4, P2)는 M6: 리플레이는 참가자만 열 수 있다
    });
  });
}
